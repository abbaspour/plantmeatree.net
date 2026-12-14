import { enqueueEmail, getCheckout, orderOwner, ownerOfCart, recordInteraction, subjectOfCartOwner } from "@plantmeatree/core";
import { type Channel, type Order, formatAud } from "@plantmeatree/shared";
import type { Deps } from "./deps.js";
import { drainOutbox } from "./email/drain.js";
import { resendMailer } from "./email/mailer.js";
import type { Env } from "./env.js";

/**
 * What happens once an order has just been made from a payment, however the payment arrived (Stripe's page, or a UCP
 * platform paying with a test card): the history line, the two emails, and the order notice for a UCP platform.
 * It runs once per order, so the callers only call it when the order was newly created.
 */
export async function settlePaidOrder(env: Env, deps: Deps, waitUntil: (p: Promise<unknown>) => void, order: Order, checkoutId: string): Promise<void> {
  const db = env.DB;
  const checkout = await getCheckout(db, checkoutId);
  const owner = checkout ? await ownerOfCart(db, checkout.cart_id) : null;
  const subject = checkout && owner ? subjectOfCartOwner(owner, checkout.channel) : null;
  if (subject && checkout) {
    // The payment may arrive from Stripe, so the channel and agent are the ones recorded when the checkout began.
    await recordInteraction(db, {
      subject,
      channel: checkout.channel as Channel,
      agent_id: checkout.agent_id,
      agent_name: checkout.agent_name,
      verified: checkout.agent_verified === 1 || checkout.channel === "web",
      // a guest who linked an account before paying has paid as that account
      signed_in: owner?.type === "user" || (await orderOwner(db, order.id))?.user_sub != null,
      action: "payment.completed",
      resource_type: "order",
      resource_id: order.id,
      summary: `Paid ${formatAud(order.total_cents)} for order ${order.id}`,
    });
  }
  if (order.guest_email) {
    await enqueueEmail(db, "invoice", order.guest_email, order.id);
    await enqueueEmail(db, "order_notification", order.guest_email, order.id);
  } else {
    console.warn(`order ${order.id} has no email address; no invoice sent`);
  }
  // A UCP platform hears about its order through a signed webhook; the outbox retries it if the platform is down.
  if (order.channel === "ucp" && order.agent_id) await enqueueEmail(db, "ucp_webhook", order.agent_id, order.id);

  // Send now rather than waiting for the cron; failures are retried later.
  waitUntil(drainOutbox(env, deps.mailer ?? resendMailer(env.RESEND_API_KEY, env.EMAIL_FROM), deps.stripe, deps).catch((e) => console.error("outbox drain failed", e)));
}
