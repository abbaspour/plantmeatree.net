import { type Order, formatAud } from "@plantmeatree/shared";

/** Everything a user typed (gift notes, names) is escaped: these go into HTML email. */
export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export interface MailContext {
  businessName: string;
  abn: string;
  /** a link to the order page: includes the signed token for guests */
  orderUrl: string;
  /** Stripe's hosted invoice PDF, when we have it */
  invoicePdfUrl: string | null;
}

export interface Rendered {
  subject: string;
  html: string;
  text: string;
}

function lineHtml(i: Order["items"][number]): string {
  const note = i.gift_note
    ? `<div style="color:#555;font-size:13px">Gift note${i.recipient_name ? ` for ${esc(i.recipient_name)}` : ""}: &ldquo;${esc(i.gift_note)}&rdquo;</div>`
    : "";
  return `<tr><td style="padding:8px 0;border-bottom:1px solid #eee"><strong>${esc(i.product_name)}</strong><br><em style="color:#666">${esc(i.botanical_name)}</em>${note}</td>
<td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right">${i.quantity} &times; ${formatAud(i.unit_price_cents)}</td>
<td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right">${formatAud(i.unit_price_cents * i.quantity)}</td></tr>`;
}

function lineText(i: Order["items"][number]): string {
  const note = i.gift_note ? `\n    Gift note${i.recipient_name ? ` for ${i.recipient_name}` : ""}: "${i.gift_note}"` : "";
  return `  ${i.quantity} x ${i.product_name} (${i.botanical_name}) @ ${formatAud(i.unit_price_cents)} = ${formatAud(i.unit_price_cents * i.quantity)}${note}`;
}

const wrap = (inner: string): string =>
  `<!doctype html><html><body style="font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#1a2e1a">${inner}</body></html>`;

/** A tax invoice: Australian rules want the word "tax invoice", the ABN, and the GST amount. */
export function renderInvoice(order: Order, ctx: MailContext): Rendered {
  const date = (order.paid_at ?? order.created_at).slice(0, 10);
  const html = wrap(`
<h1 style="color:#2f6b2f">Tax invoice ${esc(order.id)}</h1>
<p>${esc(ctx.businessName)}<br>ABN ${esc(ctx.abn)}<br>Date: ${date}</p>
<table style="width:100%;border-collapse:collapse">${order.items.map(lineHtml).join("")}</table>
<p style="text-align:right">Subtotal (excl. GST): ${formatAud(order.subtotal_cents)}<br>
GST (included in the total): ${formatAud(order.gst_cents)}<br>
<strong>Total paid (AUD, incl. GST): ${formatAud(order.total_cents)}</strong></p>
<p><a href="${esc(ctx.orderUrl)}">View your order</a>${ctx.invoicePdfUrl ? ` &middot; <a href="${esc(ctx.invoicePdfUrl)}">Download the PDF</a>` : ""}</p>`);
  const text = [
    `TAX INVOICE ${order.id}`,
    `${ctx.businessName}, ABN ${ctx.abn}`,
    `Date: ${date}`,
    "",
    ...order.items.map(lineText),
    "",
    `Subtotal (excl. GST): ${formatAud(order.subtotal_cents)}`,
    `GST (included in the total): ${formatAud(order.gst_cents)}`,
    `Total paid (AUD, incl. GST): ${formatAud(order.total_cents)}`,
    "",
    `View your order: ${ctx.orderUrl}`,
    ...(ctx.invoicePdfUrl ? [`PDF: ${ctx.invoicePdfUrl}`] : []),
  ].join("\n");
  return { subject: `Tax invoice ${order.id} from ${ctx.businessName}`, html, text };
}

export function renderOrderNotification(order: Order, ctx: MailContext): Rendered {
  const trees = order.items.reduce((n, i) => n + i.quantity, 0);
  const html = wrap(`
<h1 style="color:#2f6b2f">Thank you${order.guest_name ? `, ${esc(order.guest_name)}` : ""}!</h1>
<p>Your order <strong>${esc(order.id)}</strong> is confirmed. We will plant ${trees} ${trees === 1 ? "tree" : "trees"} for you and email you when each is in the ground.</p>
<table style="width:100%;border-collapse:collapse">${order.items.map(lineHtml).join("")}</table>
<p><a href="${esc(ctx.orderUrl)}">See your order</a></p>`);
  const text = [
    `Thank you${order.guest_name ? `, ${order.guest_name}` : ""}!`,
    "",
    `Your order ${order.id} is confirmed. We will plant ${trees} ${trees === 1 ? "tree" : "trees"} for you and email you when each is in the ground.`,
    "",
    ...order.items.map(lineText),
    "",
    `See your order: ${ctx.orderUrl}`,
  ].join("\n");
  return { subject: `Your trees are on their way: order ${order.id}`, html, text };
}
