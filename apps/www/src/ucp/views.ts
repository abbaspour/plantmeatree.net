import type { CheckoutRecord } from "@plantmeatree/core";
import { type Cart, type Order, formatAud } from "@plantmeatree/shared";
import { orderUrl } from "../email/drain.js";
import type { Env } from "../env.js";
import { signToken } from "../tokens.js";
import { CAPABILITY, type Negotiated, envelope } from "./profile.js";

export type Severity = "recoverable" | "requires_buyer_input" | "requires_buyer_review" | "unrecoverable";

export interface UcpMessage {
  type: "error" | "warning" | "info";
  code: string;
  content: string;
  severity?: Severity;
  path?: string;
}

export const errorMessage = (code: string, content: string, severity: Severity, path?: string): UcpMessage => ({ type: "error", code, content, severity, ...(path ? { path } : {}) });
export const infoMessage = (code: string, content: string): UcpMessage => ({ type: "info", code, content });

/**
 * Prices include GST, so the subtotal is what the lines add up to, and the GST is said in words rather than added on
 * top: the buyer pays exactly the total, and a platform that adds up the lines gets the same number.
 */
export const gstNote = (cart: Pick<Cart, "gst_cents">): UcpMessage => infoMessage("gst_included", `Prices include GST of ${formatAud(cart.gst_cents)}.`);

/** The page a buyer is sent to when a checkout needs them: it opens Stripe's payment page for this checkout. */
export async function continueUrl(env: Env, checkoutId: string): Promise<string> {
  return `${env.ORIGIN}/ucp/continue/${checkoutId}?t=${await signToken(env.ORDER_LINK_SECRET, "ucp-continue", checkoutId)}`;
}

const money = (amount: number, type: "subtotal" | "total") => ({ type, amount });

export interface CheckoutViewArgs {
  env: Env;
  neg: Negotiated;
  record: CheckoutRecord;
  cart: Cart;
  messages?: UcpMessage[];
  order?: { id: string; url: string } | null;
  /** the status to show, when it differs from the stored one */
  status?: string;
}

export async function checkoutView(a: CheckoutViewArgs) {
  const { record, cart } = a;
  const status = a.status ?? record.status;
  const open = status !== "completed" && status !== "canceled";
  const email = record.buyer.email;
  const [first, ...rest] = (record.buyer.name ?? "").split(" ").filter(Boolean);
  return {
    ucp: envelope(a.env, a.neg, [CAPABILITY.checkout], { handlers: true }),
    id: record.id,
    status,
    currency: "AUD",
    line_items: cart.items.map((l) => ({
      id: l.id,
      item: { id: l.product_id, title: l.name, price: l.unit_price_cents, ...(l.image_url ? { image_url: l.image_url.startsWith("http") ? l.image_url : `${a.env.ORIGIN}${l.image_url}` } : {}) },
      quantity: l.quantity,
      totals: [money(l.line_total_cents, "subtotal"), money(l.line_total_cents, "total")],
    })),
    totals: [{ ...money(record.total_cents, "subtotal"), display_text: "Subtotal (GST included)" }, money(record.total_cents, "total")],
    links: [
      { type: "terms_of_service", url: `${a.env.ORIGIN}/about`, title: "About plantmeatree" },
      { type: "privacy_policy", url: `${a.env.ORIGIN}/about`, title: "About plantmeatree" },
    ],
    ...(email || first ? { buyer: { ...(email ? { email } : {}), ...(first ? { first_name: first } : {}), ...(rest.length ? { last_name: rest.join(" ") } : {}) } } : {}),
    messages: [...(a.messages ?? []), ...(open ? [gstNote(cart)] : [])],
    ...(open ? { continue_url: await continueUrl(a.env, record.id) } : {}),
    expires_at: record.expires_at,
    ...(a.order ? { order: { id: a.order.id, permalink_url: a.order.url } } : {}),
  };
}

/** An outcome with no resource to show: HTTP 200 with the error envelope, as UCP asks for business outcomes. */
export function errorBody(env: Env, neg: Negotiated, names: string[], messages: UcpMessage[], continueTo?: string) {
  return { ucp: envelope(env, neg, names, { error: true }), messages, ...(continueTo ? { continue_url: continueTo } : {}) };
}

const ORDER_LABEL: Record<Order["status"], string> = {
  pending_payment: "Waiting for payment",
  paid: "Paid",
  scheduled: "Planting scheduled",
  planted: "Planted",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

/** The order as UCP describes it, which is also the body of an order webhook. */
export async function orderView(env: Env, neg: Negotiated, order: Order, userSub: string | null, checkoutId: string | null) {
  const planted = order.status === "planted";
  const lines = order.items.map((i, n) => {
    const total = i.unit_price_cents * i.quantity;
    return {
      id: `li_${n + 1}`,
      item: { id: i.product_id, title: i.product_name, price: i.unit_price_cents },
      quantity: { original: i.quantity, total: i.quantity, fulfilled: planted ? i.quantity : 0 },
      totals: [money(total, "subtotal"), money(total, "total")],
      status: planted ? "fulfilled" : "processing",
    };
  });
  return {
    ucp: envelope(env, neg, [CAPABILITY.order]),
    id: order.id,
    label: ORDER_LABEL[order.status],
    checkout_id: checkoutId ?? order.id,
    permalink_url: await orderUrl(env, order.id, userSub),
    line_items: lines,
    // Trees are planted by us in Greater Sydney, so nothing is shipped: there is no destination to promise.
    fulfillment: { expectations: [], events: [] },
    currency: "AUD",
    totals: [money(order.total_cents, "subtotal"), money(order.total_cents, "total")],
  };
}
