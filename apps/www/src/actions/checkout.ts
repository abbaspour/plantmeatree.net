import { type CheckoutRecord, attachStripeSession, findOpenCart, getCart, getCheckout, orderIdForCheckout, ownerOfCart, startCheckout } from "@plantmeatree/core";
import { type Buyer, type Cart, DomainError, formatAud } from "@plantmeatree/shared";
import type { Deps } from "../deps.js";
import { orderUrl } from "../email/drain.js";
import type { Env } from "../env.js";
import { stripeFrom } from "../checkout-flow.js";
import type { Actor } from "./actor.js";

/**
 * Freezes the actor's cart into a checkout (totals computed on the server). Nothing is charged and no payment page
 * exists yet. Asking again while a checkout is live refreshes it (`quiet` skips the history line for that).
 * Throws `cart_empty` for an empty cart.
 */
export async function openCheckout(a: Actor, buyer: Buyer = {}, opts: { quiet?: boolean } = {}) {
  const cartId = a.owner ? await findOpenCart(a.env.DB, a.owner) : null;
  if (!cartId) throw new DomainError("cart_empty", "your cart is empty", 422);

  const record = await startCheckout(a.env.DB, {
    cartId,
    channel: a.cls.channel,
    agentId: a.cls.agent_id,
    agentName: a.cls.agent_name,
    agentVerified: a.cls.verified && a.cls.agent_id !== null,
    buyer: { ...buyer, email: buyer.email ?? a.email },
  });
  const cart: Cart = await getCart(a.env.DB, cartId);
  if (!opts.quiet) {
    a.track({
      action: "checkout.start",
      resource_type: "checkout",
      resource_id: record.id,
      summary: `Started checkout for ${formatAud(record.total_cents)}`,
    });
  }
  return { record, cart };
}

/**
 * Makes (or finds again) the Stripe Checkout page for a checkout: the person pays there, in their own browser.
 * Asking twice for the same totals gives the same page. Throws a `StripeError` if Stripe can't be reached.
 */
export async function paymentPage(env: Env, deps: Deps, record: CheckoutRecord, cart: Cart): Promise<string> {
  const session = await stripeFrom(env, deps).createCheckoutSession({
    checkoutId: record.id,
    customerEmail: record.buyer.email,
    successUrl: `${env.ORIGIN}/checkout/${record.id}/done`,
    cancelUrl: `${env.ORIGIN}/cart`,
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    lines: cart.items.map((l) => ({
      name: l.name,
      description: l.gift_note ? `Gift${l.recipient_name ? ` for ${l.recipient_name}` : ""}: ${l.gift_note}` : undefined,
      unitAmountCents: l.unit_price_cents,
      quantity: l.quantity,
    })),
  });
  await attachStripeSession(env.DB, record.id, session.id);
  return session.url;
}

/**
 * Opens a checkout and its Stripe page in one go: what the website and chat assistants do. Throws `cart_empty` for
 * an empty cart, and a `StripeError` if Stripe can't be reached (each channel words that in its own way).
 */
export async function startPayment(a: Actor, buyer: Buyer = {}) {
  const { record, cart } = await openCheckout(a, buyer);
  const url = await paymentPage(a.env, a.deps, record, cart);
  return { record, url, cart };
}

/**
 * Where a checkout stands: still waiting, or paid with an order. Null when it isn't the actor's own: someone
 * else's checkout looks exactly like one that doesn't exist.
 */
export async function checkoutStatus(a: Actor, checkoutId: string) {
  const record = await getCheckout(a.env.DB, checkoutId);
  const owner = record ? await ownerOfCart(a.env.DB, record.cart_id) : null;
  if (!record || !owner || !a.owner || owner.type !== a.owner.type || owner.id !== a.owner.id) return null;

  const orderId = await orderIdForCheckout(a.env.DB, record.id);
  return {
    record,
    order: orderId ? { id: orderId, url: await orderUrl(a.env, orderId, owner.type === "user" ? owner.id : null) } : null,
  };
}
