import { type Buyer, type CartOwner, type Channel, DomainError, type Order, type OrderItem, type Subject } from "@plantmeatree/shared";
import { getCart } from "./cart.js";
import { newId, nowIso } from "./util.js";

export interface CheckoutRecord {
  id: string;
  cart_id: string;
  channel: Channel;
  agent_id: string | null;
  agent_name: string | null;
  agent_verified: number;
  status: string;
  buyer: Buyer;
  subtotal_cents: number;
  gst_cents: number;
  total_cents: number;
  continue_url: string | null;
  stripe_checkout_session_id: string | null;
  expires_at: string;
}

interface CheckoutRow extends Omit<CheckoutRecord, "buyer"> {
  buyer: string;
}

const CHECKOUT_MINUTES = 60;

/**
 * Freezes the cart's totals into a checkout. The server computes every amount; nothing a client
 * sends is trusted. A cart can have one live checkout at a time: starting again reuses it.
 */
export async function startCheckout(
  db: D1Database,
  args: {
    cartId: string;
    channel: Channel;
    agentId?: string | null;
    agentName?: string | null;
    agentVerified?: boolean;
    buyer?: Buyer;
  },
): Promise<CheckoutRecord> {
  const cart = await getCart(db, args.cartId);
  if (cart.items.length === 0) throw new DomainError("cart_empty", "your cart is empty", 422);

  const live = await db
    .prepare(
      `SELECT * FROM checkouts WHERE cart_id = ?1 AND status IN ('incomplete','requires_escalation','ready_for_complete') AND expires_at > ?2`,
    )
    .bind(args.cartId, nowIso())
    .first<CheckoutRow>();
  if (live) {
    // The cart may have changed since: refresh the totals and drop any Stripe session built from the old ones.
    await db
      .prepare(
        `UPDATE checkouts SET subtotal_cents = ?1, gst_cents = ?2, total_cents = ?3, buyer = ?4,
                stripe_checkout_session_id = NULL, updated_at = ?5 WHERE id = ?6`,
      )
      .bind(cart.subtotal_cents, cart.gst_cents, cart.total_cents, JSON.stringify(args.buyer ?? {}), nowIso(), live.id)
      .run();
    return (await getCheckout(db, live.id))!;
  }

  const id = newId("chk");
  const expires = new Date(Date.now() + CHECKOUT_MINUTES * 60_000).toISOString();
  await db
    .prepare(
      `INSERT INTO checkouts (id, cart_id, channel, agent_id, agent_name, agent_verified, status, buyer,
                              subtotal_cents, gst_cents, total_cents, expires_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'ready_for_complete', ?7, ?8, ?9, ?10, ?11)`,
    )
    .bind(
      id,
      args.cartId,
      args.channel,
      args.agentId ?? null,
      args.agentName ?? null,
      args.agentVerified ? 1 : 0,
      JSON.stringify(args.buyer ?? {}),
      cart.subtotal_cents,
      cart.gst_cents,
      cart.total_cents,
      expires,
    )
    .run();
  return (await getCheckout(db, id))!;
}

export async function getCheckout(db: D1Database, id: string): Promise<CheckoutRecord | null> {
  const row = await db.prepare(`SELECT * FROM checkouts WHERE id = ?1`).bind(id).first<CheckoutRow>();
  return row ? { ...row, buyer: JSON.parse(row.buyer) as Buyer } : null;
}

/** The cart's owner, so the paid order can be attached to the account when there is one. */
async function cartOwner(db: D1Database, cartId: string): Promise<CartOwner & { status: string }> {
  const row = await db
    .prepare(`SELECT owner_type, owner_id, status FROM carts WHERE id = ?1`)
    .bind(cartId)
    .first<{ owner_type: CartOwner["type"]; owner_id: string; status: string }>();
  if (!row) throw new DomainError("cart_not_found", "cart not found", 404);
  return { type: row.owner_type, id: row.owner_id, status: row.status };
}

/** Moves a checkout along its UCP-style states. A finished checkout (completed, canceled) never moves again. */
export async function setCheckoutStatus(
  db: D1Database,
  id: string,
  status: "incomplete" | "requires_escalation" | "ready_for_complete" | "canceled",
): Promise<void> {
  await db
    .prepare(`UPDATE checkouts SET status = ?1, updated_at = ?2 WHERE id = ?3 AND status NOT IN ('completed','canceled')`)
    .bind(status, nowIso(), id)
    .run();
}

export async function attachStripeSession(db: D1Database, checkoutId: string, sessionId: string): Promise<void> {
  await db
    .prepare(`UPDATE checkouts SET stripe_checkout_session_id = ?1, updated_at = ?2 WHERE id = ?3`)
    .bind(sessionId, nowIso(), checkoutId)
    .run();
}

export interface PaidArgs {
  checkoutId: string;
  paymentIntentId: string;
  invoiceId?: string | null;
  invoicePdfUrl?: string | null;
  email?: string | null;
  name?: string | null;
}

interface OrderRow {
  id: string;
  user_sub: string | null;
  guest_email: string | null;
  guest_name: string | null;
  channel: string;
  agent_id: string | null;
  status: Order["status"];
  subtotal_cents: number;
  gst_cents: number;
  total_cents: number;
  invoice_pdf_url: string | null;
  paid_at: string | null;
  created_at: string;
  checkout_id: string | null;
  cart_id: string | null;
}

/**
 * Turns a paid checkout into an order. Safe to call twice (Stripe retries webhooks, and the success
 * page may race them): the second call returns the order the first one made.
 */
export async function completePaidCheckout(db: D1Database, a: PaidArgs): Promise<{ order: Order; created: boolean }> {
  const existing = await db.prepare(`SELECT id FROM orders WHERE checkout_id = ?1`).bind(a.checkoutId).first<{ id: string }>();
  if (existing) return { order: (await getOrderById(db, existing.id))!, created: false };

  const checkout = await getCheckout(db, a.checkoutId);
  if (!checkout) throw new DomainError("checkout_not_found", "checkout not found", 404);
  const owner = await cartOwner(db, checkout.cart_id);

  // The order number comes from a counter, so two simultaneous payments can't share one.
  const year = new Date().getUTCFullYear();
  const counter = await db
    .prepare(
      `INSERT INTO counters (name, value) VALUES (?1, 1)
       ON CONFLICT(name) DO UPDATE SET value = value + 1 RETURNING value`,
    )
    .bind(`order:${year}`)
    .first<{ value: number }>();
  const orderId = `PMT-${year}-${String(counter!.value).padStart(6, "0")}`;
  // One reading of the clock for the order's `paid_at` and `created_at` (and the rows it updates): D1's own default for
  // `created_at` comes from another clock, which put `paid_at` before `created_at` by some milliseconds.
  const paidAt = nowIso();
  const userSub = owner.type === "user" ? owner.id : await linkedUserOf(db, owner, checkout.channel);
  const email = a.email ?? checkout.buyer.email ?? null;
  const name = a.name ?? checkout.buyer.name ?? null;

  await db.batch([
    db
      .prepare(
        `INSERT INTO orders (id, checkout_id, user_sub, guest_email, guest_name, channel, agent_id, status,
                             subtotal_cents, gst_cents, total_cents, stripe_payment_intent_id, stripe_invoice_id,
                             invoice_pdf_url, paid_at, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'paid', ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14)`,
      )
      .bind(
        orderId,
        checkout.id,
        userSub,
        email,
        name,
        checkout.channel,
        checkout.agent_id,
        checkout.subtotal_cents,
        checkout.gst_cents,
        checkout.total_cents,
        a.paymentIntentId,
        a.invoiceId ?? null,
        a.invoicePdfUrl ?? null,
        paidAt,
      ),
    db
      .prepare(
        `INSERT INTO order_items (id, order_id, product_id, product_name, botanical_name, unit_price_cents,
                                  quantity, gift_note, recipient_name)
         SELECT 'oi_' || lower(hex(randomblob(12))), ?1, p.id, p.name, p.botanical_name, p.price_cents,
                i.quantity, i.gift_note, i.recipient_name
           FROM cart_items i JOIN products p ON p.id = i.product_id
          WHERE i.cart_id = ?2`,
      )
      .bind(orderId, checkout.cart_id),
    db.prepare(`UPDATE checkouts SET status = 'completed', updated_at = ?1 WHERE id = ?2`).bind(paidAt, checkout.id),
    db.prepare(`UPDATE carts SET status = 'checked_out', updated_at = ?1 WHERE id = ?2`).bind(paidAt, checkout.cart_id),
  ]);
  return { order: (await getOrderById(db, orderId))!, created: true };
}

/** A guest who has since linked an account (UCP identity linking): their orders belong to that account. */
async function linkedUserOf(db: D1Database, owner: CartOwner, channel: string): Promise<string | null> {
  // `agent` carts are UCP's guest checkouts. MCP guests use Auth0 anonymous sessions (`anon` carts), linked on sign-in.
  if (owner.type !== "agent" || channel !== "ucp") return null;
  const aliasType = "ucp_guest";
  const row = await db
    .prepare(`SELECT user_sub FROM identities WHERE alias_type = ?1 AND alias_id = ?2`)
    .bind(aliasType, owner.id)
    .first<{ user_sub: string }>();
  return row?.user_sub ?? null;
}

/** Internal read: no ownership check. Callers must authorise first. */
export async function getOrderById(db: D1Database, id: string): Promise<Order | null> {
  const row = await db
    .prepare(
      `SELECT o.id, o.user_sub, o.guest_email, o.guest_name, o.channel, o.agent_id, o.status, o.subtotal_cents, o.gst_cents,
              o.total_cents, o.invoice_pdf_url, o.paid_at, o.created_at, o.checkout_id, c.cart_id
         FROM orders o LEFT JOIN checkouts c ON c.id = o.checkout_id WHERE o.id = ?1`,
    )
    .bind(id)
    .first<OrderRow>();
  if (!row) return null;
  const { results } = await db
    .prepare(
      `SELECT product_id, product_name, botanical_name, unit_price_cents, quantity, gift_note, recipient_name
         FROM order_items WHERE order_id = ?1 ORDER BY rowid`,
    )
    .bind(id)
    .all<OrderItem>();
  return {
    id: row.id,
    status: row.status,
    channel: row.channel,
    agent_id: row.agent_id,
    guest_email: row.guest_email,
    guest_name: row.guest_name,
    buyer: { name: row.guest_name, email: row.guest_email },
    checkout_id: row.checkout_id,
    cart_id: row.cart_id,
    subtotal_cents: row.subtotal_cents,
    gst_cents: row.gst_cents,
    total_cents: row.total_cents,
    currency: "AUD",
    invoice_pdf_url: row.invoice_pdf_url,
    paid_at: row.paid_at,
    created_at: row.created_at,
    items: results,
  };
}

export async function checkoutIdOfOrder(db: D1Database, id: string): Promise<string | null> {
  return (await db.prepare(`SELECT checkout_id FROM orders WHERE id = ?1`).bind(id).first<{ checkout_id: string | null }>())?.checkout_id ?? null;
}

/** Who owns an order, for authorisation. */
export async function orderOwner(db: D1Database, id: string): Promise<{ user_sub: string | null } | null> {
  return db.prepare(`SELECT user_sub FROM orders WHERE id = ?1`).bind(id).first<{ user_sub: string | null }>();
}

export async function listOrders(db: D1Database, userSub: string, limit = 50): Promise<Order[]> {
  const { results } = await db
    .prepare(`SELECT id FROM orders WHERE user_sub = ?1 ORDER BY created_at DESC, id DESC LIMIT ?2`)
    .bind(userSub, Math.min(limit, 100))
    .all<{ id: string }>();
  const orders = await Promise.all(results.map((r) => getOrderById(db, r.id)));
  return orders.filter((o): o is Order => o !== null);
}

/** Who a cart's owner is in the interaction log. */
export function subjectOfCartOwner(owner: CartOwner, channel: Channel): Subject | null {
  switch (owner.type) {
    case "user":
      return { type: "user", id: owner.id };
    case "anon":
      return { type: "anon", id: owner.id };
    case "poppy":
      return { type: "poppy_user", id: owner.id };
    case "agent":
      return channel === "ucp" ? { type: "ucp_guest", id: owner.id } : null;
  }
}

/** The cart's owner, for attributing what happens to it (a payment arrives from Stripe, not from the buyer). */
export async function ownerOfCart(db: D1Database, cartId: string): Promise<CartOwner | null> {
  const row = await db
    .prepare(`SELECT owner_type, owner_id FROM carts WHERE id = ?1`)
    .bind(cartId)
    .first<{ owner_type: CartOwner["type"]; owner_id: string }>();
  return row ? { type: row.owner_type, id: row.owner_id } : null;
}

export async function orderIdForCheckout(db: D1Database, checkoutId: string): Promise<string | null> {
  const row = await db.prepare(`SELECT id FROM orders WHERE checkout_id = ?1`).bind(checkoutId).first<{ id: string }>();
  return row?.id ?? null;
}

export async function markCheckoutCanceledBySession(db: D1Database, sessionId: string): Promise<void> {
  await db
    .prepare(`UPDATE checkouts SET status = 'canceled', updated_at = ?1 WHERE stripe_checkout_session_id = ?2 AND status != 'completed'`)
    .bind(nowIso(), sessionId)
    .run();
}

export async function markOrderRefunded(db: D1Database, paymentIntentId: string): Promise<string | null> {
  const row = await db
    .prepare(`UPDATE orders SET status = 'refunded', updated_at = ?1 WHERE stripe_payment_intent_id = ?2 AND status != 'refunded' RETURNING id`)
    .bind(nowIso(), paymentIntentId)
    .first<{ id: string }>();
  return row?.id ?? null;
}

export async function setOrderInvoice(db: D1Database, orderId: string, invoiceId: string, pdfUrl: string | null): Promise<void> {
  await db
    .prepare(`UPDATE orders SET stripe_invoice_id = ?1, invoice_pdf_url = COALESCE(?2, invoice_pdf_url), updated_at = ?3 WHERE id = ?4`)
    .bind(invoiceId, pdfUrl, nowIso(), orderId)
    .run();
}

/** The Stripe invoice id for an order, and whether we already hold its PDF link. */
export async function invoiceRef(db: D1Database, orderId: string): Promise<{ invoice_id: string | null; pdf_url: string | null }> {
  const row = await db
    .prepare(`SELECT stripe_invoice_id AS invoice_id, invoice_pdf_url AS pdf_url FROM orders WHERE id = ?1`)
    .bind(orderId)
    .first<{ invoice_id: string | null; pdf_url: string | null }>();
  return row ?? { invoice_id: null, pdf_url: null };
}
