import { completePaidCheckout, markCheckoutCanceledBySession, markOrderRefunded } from "@plantmeatree/core";
import { Hono } from "hono";
import type { AppEnv } from "../app-context.js";
import { apiError, json } from "../http.js";
import { settlePaidOrder } from "../settle.js";
import { verifyStripeSignature } from "../stripe/webhook.js";

export const stripeWebhook = new Hono<AppEnv>();

interface StripeEvent {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
}

const asString = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const asRecord = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});

/**
 * Stripe tells us what happened. Handlers are idempotent, because Stripe retries and may deliver an event
 * twice; an event we have fully handled is remembered and answered with 200 straight away.
 */
stripeWebhook.post("/", async (c) => {
  const payload = await c.req.text();
  if (!(await verifyStripeSignature(payload, c.req.header("stripe-signature") ?? null, c.env.STRIPE_WEBHOOK_SECRET))) {
    return apiError(400, "invalid_signature");
  }
  let event: StripeEvent;
  try {
    event = JSON.parse(payload) as StripeEvent;
  } catch {
    return apiError(400, "invalid_request", "the body must be JSON");
  }
  const db = c.env.DB;
  if (await db.prepare(`SELECT 1 FROM stripe_events WHERE id = ?1`).bind(event.id).first()) return json({ received: true, duplicate: true });

  const obj = event.data.object;
  switch (event.type) {
    case "checkout.session.completed": {
      if (obj.payment_status !== "paid") break; // an async payment method: wait for it to succeed
      const checkoutId = asString(asRecord(obj.metadata).checkout_id) ?? asString(obj.client_reference_id);
      const paymentIntent = asString(obj.payment_intent);
      if (!checkoutId || !paymentIntent) return apiError(400, "invalid_request", "the session names no checkout or payment");
      const details = asRecord(obj.customer_details);
      const { order, created } = await completePaidCheckout(db, {
        checkoutId,
        paymentIntentId: paymentIntent,
        invoiceId: asString(obj.invoice),
        email: asString(details.email) ?? asString(obj.customer_email),
        name: asString(details.name),
      });
      if (created) await settlePaidOrder(c.env, c.get("deps"), (p) => c.executionCtx.waitUntil(p), order, checkoutId);
      break;
    }
    case "checkout.session.expired": {
      const id = asString(obj.id);
      if (id) await markCheckoutCanceledBySession(db, id);
      break;
    }
    case "charge.refunded": {
      const pi = asString(obj.payment_intent);
      if (pi) await markOrderRefunded(db, pi);
      break;
    }
    default:
      break; // events we didn't ask for, or don't act on
  }
  await db.prepare(`INSERT OR IGNORE INTO stripe_events (id, type) VALUES (?1, ?2)`).bind(event.id, event.type).run();
  return json({ received: true });
});
