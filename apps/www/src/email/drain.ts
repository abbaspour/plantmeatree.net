import { dueEmails, getOrderById, invoiceRef, markFailed, markSent, orderOwner, setOrderInvoice } from "@plantmeatree/core";
import type { Deps } from "../deps.js";
import type { Env } from "../env.js";
import { deliverOrderWebhook } from "../ucp/webhooks.js";
import { signToken } from "../tokens.js";
import type { StripeClient } from "../stripe/client.js";
import type { Mailer } from "./mailer.js";
import { type MailContext, type Rendered, renderInvoice, renderOrderNotification } from "./templates.js";

/** Order pages for guests carry a signed token, because a guest has no account to sign in to. */
export async function orderUrl(env: Env, orderId: string, userSub: string | null): Promise<string> {
  const base = `${env.ORIGIN}/orders/${orderId}`;
  if (userSub) return base;
  return `${base}?t=${await signToken(env.ORDER_LINK_SECRET, "order", orderId)}`;
}

/**
 * Sends every message that is due. A failure is recorded and retried later with growing delays; one bad
 * message never blocks the others.
 */
export async function drainOutbox(env: Env, mailer: Mailer, stripe?: StripeClient, deps: Deps = {}): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  for (const row of await dueEmails(env.DB)) {
    try {
      if (row.kind === "ucp_webhook") {
        await deliverOrderWebhook(env, deps, row.payload.order_id, row.to_email, row.id);
        await markSent(env.DB, row.id);
        sent++;
        continue;
      }
      const order = await getOrderById(env.DB, row.payload.order_id);
      if (!order) throw new Error(`order ${row.payload.order_id} not found`);
      const owner = await orderOwner(env.DB, order.id);

      // The invoice PDF is made by Stripe a moment after payment, so fetch the link when we need it.
      let pdf = order.invoice_pdf_url;
      if (row.kind === "invoice" && !pdf && stripe) {
        const ref = await invoiceRef(env.DB, order.id);
        if (ref.invoice_id) {
          const inv = await stripe.getInvoice(ref.invoice_id);
          pdf = inv.invoicePdf ?? inv.hostedInvoiceUrl;
          await setOrderInvoice(env.DB, order.id, ref.invoice_id, pdf);
        }
      }

      const ctx: MailContext = {
        businessName: env.BUSINESS_NAME,
        abn: env.BUSINESS_ABN,
        orderUrl: await orderUrl(env, order.id, owner?.user_sub ?? null),
        invoicePdfUrl: pdf,
      };
      const rendered: Rendered = row.kind === "invoice" ? renderInvoice(order, ctx) : renderOrderNotification(order, ctx);
      await mailer.send({ to: row.to_email, idempotencyKey: row.id, ...rendered });
      await markSent(env.DB, row.id);
      sent++;
    } catch (e) {
      await markFailed(env.DB, row, e instanceof Error ? e.message : String(e));
      failed++;
    }
  }
  return { sent, failed };
}
