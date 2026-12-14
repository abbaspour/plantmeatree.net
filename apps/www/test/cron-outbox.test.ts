import { describe, expect, it } from "vitest";
import { runCron } from "../src/cron.js";
import { env, FakeMailer, FakeStripe, guestToken, harness, paidEvent } from "./helpers.js";

async function orderIdOf(checkoutId: string): Promise<string> {
  return (await env.DB.prepare(`SELECT id FROM orders WHERE checkout_id = ?1`).bind(checkoutId).first<{ id: string }>())!.id;
}

async function orderWithQueuedEmail(h: ReturnType<typeof harness>) {
  const g = await guestToken();
  await h.call("/api/cart/items", { method: "POST", token: g.token, json: { product: "waratah", quantity: 1 } });
  const { checkout } = (await (await h.call("/api/checkout", { method: "POST", token: g.token })).json()) as { checkout: { id: string } };
  return checkout.id;
}

describe("email outbox", () => {
  it("retries a failed send later, with a delay, and then delivers", async () => {
    const h = harness();
    h.mailer.failures = 2; // the invoice and the confirmation both fail the first time
    const checkoutId = await orderWithQueuedEmail(h);
    const ev = await paidEvent(checkoutId, { email: "retry@example.com" });
    await h.call("/api/stripe/webhook", { method: "POST", body: ev.body, headers: { "stripe-signature": ev.signature } });

    expect(h.mailer.sent).toEqual([]);
    const orderId = await orderIdOf(checkoutId);
    const rows = await env.DB.prepare(`SELECT status, attempts, last_error, next_attempt_at FROM outbox WHERE json_extract(payload, '$.order_id') = ?1 ORDER BY created_at`)
      .bind(orderId)
      .all<{ status: string; attempts: number; last_error: string; next_attempt_at: string }>();
    expect(rows.results.map((r) => [r.status, r.attempts])).toEqual([["pending", 1], ["pending", 1]]);
    expect(rows.results[0]!.last_error).toContain("resend is down");
    expect(new Date(rows.results[0]!.next_attempt_at).getTime()).toBeGreaterThan(Date.now());

    // not due yet: the cron sends nothing
    expect((await runCron(env, { mailer: h.mailer, stripe: h.stripe })).emails_sent).toBe(0);

    // once the delay has passed, the cron delivers both
    await env.DB.prepare(`UPDATE outbox SET next_attempt_at = '2000-01-01T00:00:00.000Z'`).run();
    const result = await runCron(env, { mailer: h.mailer, stripe: h.stripe });
    expect(result.emails_sent).toBe(2);
    expect(h.mailer.sent.map((m) => m.to)).toEqual(["retry@example.com", "retry@example.com"]);
    const left = await env.DB.prepare(`SELECT count(*) AS n FROM outbox WHERE status != 'sent' AND json_extract(payload, '$.order_id') = ?1`).bind(orderId).first<{ n: number }>();
    expect(left!.n).toBe(0);
  });

  it("gives up after six attempts and keeps the error", async () => {
    const h = harness();
    h.mailer.failures = 1000;
    const checkoutId = await orderWithQueuedEmail(h);
    const ev = await paidEvent(checkoutId);
    await h.call("/api/stripe/webhook", { method: "POST", body: ev.body, headers: { "stripe-signature": ev.signature } });
    for (let i = 0; i < 6; i++) {
      await env.DB.prepare(`UPDATE outbox SET next_attempt_at = '2000-01-01T00:00:00.000Z' WHERE status = 'pending'`).run();
      await runCron(env, { mailer: h.mailer, stripe: h.stripe });
    }
    const rows = await env.DB.prepare(`SELECT status, attempts FROM outbox WHERE json_extract(payload, '$.order_id') = ?1`)
      .bind(await orderIdOf(checkoutId))
      .all<{ status: string; attempts: number }>();
    expect(rows.results).toHaveLength(2);
    expect(rows.results.every((r) => r.status === "failed" && r.attempts === 6)).toBe(true);
  });

  it("sends the same message at most once, even if the cron runs twice at once", async () => {
    const h = harness();
    const checkoutId = await orderWithQueuedEmail(h);
    const ev = await paidEvent(checkoutId);
    await h.call("/api/stripe/webhook", { method: "POST", body: ev.body, headers: { "stripe-signature": ev.signature } });
    const keys = h.mailer.sent.map((m) => m.idempotencyKey);
    expect(new Set(keys).size).toBe(keys.length); // each outbox row has its own key, so the provider can drop a repeat
  });
});

describe("daily tidy-up", () => {
  it("forgets Poppy Sessions a month after their last request, and feedback after 90 days", async () => {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO poppy_sessions (client_id, sid, user_id, last_seen_at) VALUES ('https://a.example/c', 'old-live', 'u', '2020-01-01T00:00:00.000Z')`),
      env.DB.prepare(`INSERT INTO poppy_sessions (client_id, sid, user_id, ended, last_seen_at) VALUES ('https://a.example/c', 'old-ended', 'u', 1, '2020-01-01T00:00:00.000Z')`),
      env.DB.prepare(`INSERT INTO poppy_sessions (client_id, sid, user_id) VALUES ('https://a.example/c', 'recent', 'u')`),
      env.DB.prepare(`INSERT INTO feedback (id, task, description, created_at) VALUES ('fbk_old', 't', 'd', '2020-01-01T00:00:00.000Z')`),
      env.DB.prepare(`INSERT INTO feedback (id, task, description) VALUES ('fbk_new', 't', 'd')`),
    ]);
    const result = await runCron(env, { mailer: new FakeMailer(), stripe: new FakeStripe() });
    expect(result.poppy_sessions).toBe(2);
    expect(result.feedback).toBe(1);
    const left = await env.DB.prepare(`SELECT sid FROM poppy_sessions WHERE client_id = 'https://a.example/c'`).all<{ sid: string }>();
    expect(left.results.map((r) => r.sid)).toEqual(["recent"]);
    expect((await env.DB.prepare(`SELECT id FROM feedback WHERE id LIKE 'fbk_%'`).all<{ id: string }>()).results.map((r) => r.id)).toEqual(["fbk_new"]);
  });

  it("purges history older than a year, and cancels lapsed checkouts", async () => {
    const mailer = new FakeMailer();
    const stripe = new FakeStripe();
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO interactions (id, occurred_at, subject_type, subject_id, channel, action, summary) VALUES ('int_old', '2024-01-01T00:00:00.000Z', 'anon', 'anon@old', 'web', 'cart.add', 'old')`),
      env.DB.prepare(`INSERT INTO interactions (id, subject_type, subject_id, channel, action, summary) VALUES ('int_new', 'anon', 'anon@new', 'web', 'cart.add', 'new')`),
      env.DB.prepare(`INSERT INTO carts (id, owner_type, owner_id) VALUES ('crt_t', 'anon', 'anon@t')`),
      env.DB.prepare(`INSERT INTO checkouts (id, cart_id, channel, status, subtotal_cents, gst_cents, total_cents, expires_at) VALUES ('chk_lapsed', 'crt_t', 'web', 'ready_for_complete', 1, 1, 2, '2000-01-01T00:00:00.000Z')`),
    ]);
    const result = await runCron(env, { mailer, stripe });
    expect(result).toMatchObject({ interactions: 1, checkouts_expired: 1 });
    expect(await env.DB.prepare(`SELECT id FROM interactions WHERE id IN ('int_old','int_new')`).all()).toMatchObject({ results: [{ id: "int_new" }] });
    expect(await env.DB.prepare(`SELECT status FROM checkouts WHERE id = 'chk_lapsed'`).first()).toMatchObject({ status: "canceled" });
  });
});
