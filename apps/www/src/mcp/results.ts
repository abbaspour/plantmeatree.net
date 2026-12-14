import type { CallToolResult } from "@modelcontextprotocol/server";
import { type Cart, type InteractionRow, type Order, type Product, formatAud, totalsFromGross } from "@plantmeatree/shared";
import type { Env } from "../env.js";
import { LIVEMODE } from "../stripe/client.js";

/** Photos are served by us (or by the bucket's host, already absolute), and the chat host shows them from its own origin, so they need full URLs. */
const absolute = (env: Env, path: string | null): string | null => (path ? (path.startsWith("http") ? path : `${env.ORIGIN}${path}`) : null);

export function treeSummary(env: Env, p: Product) {
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    botanical_name: p.botanical_name,
    short_description: p.short_description,
    price_cents: p.price_cents,
    price: formatAud(p.price_cents),
    image_url: absolute(env, p.image_url),
    image_alt: p.image_alt,
    url: `${env.ORIGIN}/trees/${p.slug}`,
  };
}

export function treeDetail(env: Env, p: Product) {
  return { ...treeSummary(env, p), description: p.description_md, attributes: p.attributes, image_credit: p.image_credit };
}

type CartLike = Omit<Cart, "id"> & { id: string | null };

export function cartView(env: Env, cart: CartLike | null) {
  const c = cart ?? { id: null, items: [], ...totalsFromGross(0) };
  return {
    id: c.id,
    items: c.items.map((i) => ({
      item_id: i.id,
      slug: i.slug,
      name: i.name,
      quantity: i.quantity,
      unit_price: formatAud(i.unit_price_cents),
      line_total_cents: i.line_total_cents,
      line_total: formatAud(i.line_total_cents),
      image_url: absolute(env, i.image_url),
      gift_note: i.gift_note,
      recipient_name: i.recipient_name,
    })),
    tree_count: c.items.reduce((n, i) => n + i.quantity, 0),
    subtotal: formatAud(c.subtotal_cents),
    gst: formatAud(c.gst_cents),
    total_cents: c.total_cents,
    total: formatAud(c.total_cents),
    currency: "AUD",
  };
}

export const orderView = (env: Env, o: Order, url: string) => ({
  id: o.id,
  status: o.status,
  channel: o.channel,
  paid_at: o.paid_at,
  created_at: o.created_at,
  checkout_id: o.checkout_id,
  cart_id: o.cart_id,
  buyer: o.buyer,
  livemode: LIVEMODE,
  total: formatAud(o.total_cents),
  gst: formatAud(o.gst_cents),
  invoice_pdf_url: o.invoice_pdf_url,
  url,
  items: o.items.map((i) => ({
    name: i.product_name,
    botanical_name: i.botanical_name,
    quantity: i.quantity,
    unit_price: formatAud(i.unit_price_cents),
    gift_note: i.gift_note,
    recipient_name: i.recipient_name,
  })),
});

export const historyView = (r: InteractionRow) => ({
  when: r.occurred_at,
  channel: r.channel,
  agent: r.agent_name,
  signed_in: r.signed_in,
  action: r.action,
  details: r.summary,
});

/** A tool answer: words for the model (and for hosts with no UI), plus the data a widget draws. */
export function answer(text: string, data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text }], structuredContent: data };
}

/** A tool answer that says something went wrong, so the model tells the person instead of carrying on. */
export function failure(text: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text }] };
}

/**
 * The chat host should start sign-in. The HTTP gate in front of `/mcp` already answers a tool call that has no token
 * with a 401 challenge; this result carries the same challenge for hosts that read it from a tool result instead.
 */
export function signInChallenge(resourceMetadata: string, scopes: readonly string[], text = "Signing in to plantmeatree is needed for this."): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text }],
    _meta: { "mcp/www_authenticate": [`Bearer resource_metadata="${resourceMetadata}", scope="${scopes.join(" ")}"`] },
  };
}
