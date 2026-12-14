import { describe, expect, it } from "vitest";
import { clientToken, env, guestToken, harness, paidEvent, userToken } from "./helpers.js";

const h = harness();

const add = (token: string, body: Record<string, unknown>) => h.call("/api/cart/items", { method: "POST", token, json: body });
const startCheckout = (token: string, json?: unknown) => h.call("/api/checkout", { method: "POST", token, json });
const webhook = async (body: string, signature: string) =>
  h.call("/api/stripe/webhook", { method: "POST", body, headers: { "stripe-signature": signature } });

async function guestWithCart() {
  const g = await guestToken();
  await add(g.token, { product: "smooth-barked-apple", quantity: 2, gift_note: 'For Dad <b>"love"</b> & hugs', recipient_name: "Dad" });
  await add(g.token, { product: "coast-banksia", quantity: 1 });
  return g;
}

describe("starting a checkout", () => {
  it("refuses an empty cart", async () => {
    const { token } = await guestToken();
    const res = await startCheckout(token);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ error: "cart_empty" });
  });

  it("asks Stripe for the server's own prices, never the client's", async () => {
    const { token } = await guestWithCart();
    const res = await startCheckout(token, { buyer: { name: "Sam", email: "sam@example.com" } });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { checkout: { id: string; total_cents: number; gst_cents: number }; url: string };
    expect(body.url).toMatch(/^https:\/\/checkout\.stripe\.test\//);
    expect(body.checkout).toMatchObject({ total_cents: 8000, gst_cents: 727 });

    const session = h.stripe.sessions.at(-1)!;
    expect(session).toMatchObject({
      checkoutId: body.checkout.id,
      customerEmail: "sam@example.com",
      successUrl: `https://www.plantmeatree.test/checkout/${body.checkout.id}/done`,
      cancelUrl: "https://www.plantmeatree.test/cart",
    });
    expect(session.lines).toEqual([
      { name: "Smooth-barked Apple", description: expect.stringContaining("Gift for Dad"), unitAmountCents: 2900, quantity: 2 },
      { name: "Coast Banksia", description: undefined, unitAmountCents: 2200, quantity: 1 },
    ]);
  });

  it("uses a signed-in user's verified email when none is given", async () => {
    const user = await userToken("auth0|carol", { email: "carol@example.com" });
    await add(user, { product: "waratah", quantity: 1 });
    await startCheckout(user);
    expect(h.stripe.sessions.at(-1)!.customerEmail).toBe("carol@example.com");
  });

  it("reuses the live checkout for a cart and refreshes its totals", async () => {
    const { token } = await guestToken();
    await add(token, { product: "waratah", quantity: 1 });
    const first = (await (await startCheckout(token)).json()) as { checkout: { id: string; total_cents: number } };
    await add(token, { product: "waratah", quantity: 1 });
    const second = (await (await startCheckout(token)).json()) as { checkout: { id: string; total_cents: number } };
    expect(second.checkout.id).toBe(first.checkout.id);
    expect(first.checkout.total_cents).toBe(3500);
    expect(second.checkout.total_cents).toBe(7000);
  });

  it("answers 502 when Stripe is down, and says nothing about the cause", async () => {
    const { token } = await guestWithCart();
    h.stripe.failNext = true;
    const res = await startCheckout(token);
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toMatchObject({ error: "payment_provider_error" });
    expect(JSON.stringify(body)).not.toContain("boom");
  });

  it("shows a checkout only to the cart's owner", async () => {
    const a = await guestWithCart();
    const b = await guestToken();
    const { checkout } = (await (await startCheckout(a.token)).json()) as { checkout: { id: string } };
    expect((await h.call(`/api/checkout/${checkout.id}`, { token: a.token })).status).toBe(200);
    expect((await h.call(`/api/checkout/${checkout.id}`, { token: b.token })).status).toBe(404);
    expect((await h.call("/api/checkout/chk_nope", { token: a.token })).status).toBe(404);
  });
});

describe("the Stripe webhook", () => {
  it("rejects a bad or missing signature, and a stale one", async () => {
    const { body } = await paidEvent("chk_x");
    expect((await webhook(body, "t=1,v1=00")).status).toBe(400);
    expect((await h.call("/api/stripe/webhook", { method: "POST", body })).status).toBe(400);
    const { signStripePayload } = await import("../src/stripe/webhook.js");
    const old = await signStripePayload(body, env.STRIPE_WEBHOOK_SECRET, Math.floor(Date.now() / 1000) - 3600);
    expect((await webhook(body, old)).status).toBe(400);
    const wrongSecret = await signStripePayload(body, "whsec_other");
    expect((await webhook(body, wrongSecret)).status).toBe(400);
  });

  async function pay(token: string, event: { email?: string; name?: string } = {}) {
    const { checkout } = (await (await startCheckout(token)).json()) as { checkout: { id: string } };
    const ev = await paidEvent(checkout.id, event);
    const res = await webhook(ev.body, ev.signature);
    return { checkoutId: checkout.id, ev, res };
  }

  it("turns a paid checkout into a numbered order with a snapshot of what was bought", async () => {
    const { token } = await guestWithCart();
    const { checkoutId, res } = await pay(token);
    expect(res.status).toBe(200);

    const done = (await (await h.call(`/api/checkout/${checkoutId}`, { token })).json()) as { checkout: { status: string }; order: { id: string; url: string } };
    expect(done.checkout.status).toBe("completed");
    expect(done.order.id).toMatch(new RegExp(`^PMT-${new Date().getUTCFullYear()}-\\d{6}$`));
    expect(done.order.url).toContain("?t="); // a guest needs the signed link

    const order = await env.DB.prepare(`SELECT * FROM orders WHERE id = ?1`).bind(done.order.id).first<Record<string, unknown>>();
    expect(order).toMatchObject({ status: "paid", total_cents: 8000, gst_cents: 727, subtotal_cents: 7273, guest_email: "buyer@example.com", channel: "web" });
    // one reading of the clock: paid_at never comes before created_at
    expect(order!.paid_at).toBe(order!.created_at);

    // the checkout and the order name the cart they came from, even though a spent cart is no longer "the cart"
    const view = (await (await h.call(`/api/checkout/${checkoutId}`, { token })).json()) as { checkout: { cart_id: string; livemode: boolean } };
    expect(view.checkout).toMatchObject({ cart_id: expect.any(String), livemode: false });
    const { getOrderById } = await import("@plantmeatree/core");
    expect(await getOrderById(env.DB, done.order.id)).toMatchObject({
      checkout_id: checkoutId,
      cart_id: view.checkout.cart_id,
      buyer: { email: "buyer@example.com" },
    });
    const items = await env.DB.prepare(`SELECT product_name, quantity, gift_note, recipient_name FROM order_items WHERE order_id = ?1`).bind(done.order.id).all();
    expect(items.results).toHaveLength(2);
    expect(items.results[0]).toMatchObject({ product_name: "Smooth-barked Apple", quantity: 2, recipient_name: "Dad" });

    // the cart is spent: a fresh one starts empty
    const cart = (await (await h.call("/api/cart", { token })).json()) as { cart: { items: unknown[] } };
    expect(cart.cart.items).toEqual([]);
  });

  it("sends an invoice and a confirmation, escaping what the buyer typed", async () => {
    const { token } = await guestWithCart();
    const before = h.mailer.sent.length;
    await pay(token, { email: "dad-gifter@example.com", name: "Sam" });
    const sent = h.mailer.sent.slice(before);
    expect(sent.map((m) => m.to)).toEqual(["dad-gifter@example.com", "dad-gifter@example.com"]);
    const invoice = sent.find((m) => m.subject.startsWith("Tax invoice"))!;
    const note = sent.find((m) => m.subject.startsWith("Your trees"))!;

    expect(invoice.text).toContain("Subtotal (excl. GST): $72.73");
    expect(invoice.text).toContain("GST (included in the total): $7.27");
    expect(invoice.text).toContain("Total paid (AUD, incl. GST): $80.00");
    expect(invoice.text).toContain("ABN 00 000 000 000");
    expect(invoice.text).toContain("pay.stripe.test"); // the PDF link, fetched from Stripe
    expect(invoice.html).not.toContain("<b>");
    expect(invoice.html).toContain("&lt;b&gt;");
    expect(invoice.html).toContain("&quot;love&quot;");
    expect(note.text).toContain("3 trees");
    expect(note.text).toMatch(/orders\/PMT-\d{4}-\d{6}\?t=/);
  });

  it("is idempotent: Stripe retries and duplicate events make one order and one set of emails", async () => {
    const { token } = await guestWithCart();
    const { checkoutId, ev } = await pay(token);
    const sentAfterFirst = h.mailer.sent.length;

    const again = await webhook(ev.body, ev.signature); // the very same event
    expect(await again.json()).toMatchObject({ duplicate: true });

    const second = await paidEvent(checkoutId, { paymentIntent: "pi_different" }); // a different event for the same checkout
    expect((await webhook(second.body, second.signature)).status).toBe(200);

    const orders = await env.DB.prepare(`SELECT count(*) AS n FROM orders WHERE checkout_id = ?1`).bind(checkoutId).first<{ n: number }>();
    expect(orders!.n).toBe(1);
    expect(h.mailer.sent.length).toBe(sentAfterFirst);
  });

  it("ignores a session that isn't paid yet, and events it doesn't act on", async () => {
    const body = JSON.stringify({ id: "evt_unpaid", type: "checkout.session.completed", data: { object: { payment_status: "unpaid", metadata: { checkout_id: "x" } } } });
    const { signStripePayload } = await import("../src/stripe/webhook.js");
    expect((await webhook(body, await signStripePayload(body, env.STRIPE_WEBHOOK_SECRET))).status).toBe(200);
    const other = JSON.stringify({ id: "evt_other", type: "customer.created", data: { object: {} } });
    expect((await webhook(other, await signStripePayload(other, env.STRIPE_WEBHOOK_SECRET))).status).toBe(200);
  });

  it("marks an order refunded and a lapsed checkout canceled", async () => {
    const { token } = await guestWithCart();
    const { checkoutId, ev } = await pay(token);
    const pi = JSON.parse(ev.body).data.object.payment_intent as string;
    const { signStripePayload } = await import("../src/stripe/webhook.js");

    const refund = JSON.stringify({ id: "evt_refund", type: "charge.refunded", data: { object: { payment_intent: pi } } });
    await webhook(refund, await signStripePayload(refund, env.STRIPE_WEBHOOK_SECRET));
    const order = await env.DB.prepare(`SELECT status FROM orders WHERE checkout_id = ?1`).bind(checkoutId).first<{ status: string }>();
    expect(order!.status).toBe("refunded");

    const g = await guestWithCart();
    const { checkout } = (await (await startCheckout(g.token)).json()) as { checkout: { id: string } };
    const expired = JSON.stringify({ id: "evt_exp", type: "checkout.session.expired", data: { object: { id: h.stripe.lastSessionId } } });
    await webhook(expired, await signStripePayload(expired, env.STRIPE_WEBHOOK_SECRET));
    const row = await env.DB.prepare(`SELECT status FROM checkouts WHERE id = ?1`).bind(checkout.id).first<{ status: string }>();
    expect(row!.status).toBe("canceled");
  });

  it("keeps a past order as it was when the price changes later", async () => {
    const { token } = await guestWithCart();
    const { checkoutId } = await pay(token);
    await env.DB.prepare(`UPDATE products SET price_cents = 9900, name = 'Renamed' WHERE slug = 'coast-banksia'`).run();
    const order = await env.DB.prepare(`SELECT id FROM orders WHERE checkout_id = ?1`).bind(checkoutId).first<{ id: string }>();
    const items = await env.DB.prepare(`SELECT product_name, unit_price_cents FROM order_items WHERE order_id = ?1 ORDER BY rowid`).bind(order!.id).all();
    expect(items.results[1]).toMatchObject({ product_name: "Coast Banksia", unit_price_cents: 2200 });
  });
});

describe("reading orders", () => {
  async function paidOrder(token: string) {
    await add(token, { product: "waratah", quantity: 1 });
    const { checkout } = (await (await startCheckout(token)).json()) as { checkout: { id: string } };
    const ev = await paidEvent(checkout.id);
    await webhook(ev.body, ev.signature);
    const done = (await (await h.call(`/api/checkout/${checkout.id}`, { token })).json()) as { order: { id: string; url: string } };
    return done.order;
  }

  it("refuses an application's own token: the store API acts only for people", async () => {
    const res = await h.call("/api/orders", { token: await clientToken("gemini-client", "orders:read") });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  it("lets a guest read their order with the signed link, and nobody else", async () => {
    const g = await guestToken();
    const order = await paidOrder(g.token);
    const token = new URL(order.url).searchParams.get("t")!;

    expect((await h.call(`/api/orders/${order.id}?t=${token}`)).status).toBe(200);
    expect((await h.call(`/api/orders/${order.id}?t=${token}x`)).status).toBe(404);
    expect((await h.call(`/api/orders/${order.id}`)).status).toBe(401);
    const other = await userToken("auth0|mallory");
    expect((await h.call(`/api/orders/${order.id}`, { token: other })).status).toBe(404);
    // a token for another order doesn't work either
    expect((await h.call(`/api/orders/PMT-2000-000001?t=${token}`)).status).toBe(404);
  });

  it("lets a signed-in user list and read their own orders", async () => {
    const user = await userToken("auth0|dave");
    const order = await paidOrder(user);
    expect(order.url).not.toContain("?t="); // an account needs no signed link

    const list = (await (await h.call("/api/orders", { token: user })).json()) as { orders: Array<{ id: string; status: string }> };
    expect(list.orders.map((o) => o.id)).toEqual([order.id]);
    expect(list.orders[0]!.status).toBe("paid");
    expect((await h.call(`/api/orders/${order.id}`, { token: user })).status).toBe(200);

    const eve = await userToken("auth0|eve");
    expect(((await (await h.call("/api/orders", { token: eve })).json()) as { orders: unknown[] }).orders).toEqual([]);
    expect((await h.call(`/api/orders/${order.id}`, { token: eve })).status).toBe(404);
  });

  it("needs the orders:read scope, and a real account, to list orders", async () => {
    const guest = await guestToken();
    expect((await h.call("/api/orders", { token: guest.token })).status).toBe(401);
    const noScope = await userToken("auth0|frank", { scope: "cart:write" });
    const res = await h.call("/api/orders", { token: noScope });
    expect(res.status).toBe(403);
    expect(res.headers.get("www-authenticate")).toContain('scope="orders:read"');
  });
});
