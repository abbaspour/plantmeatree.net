import { z } from "zod";

/** How a request reached us. Set by packages/channel from the shape of the traffic. */
export const CHANNELS = ["web", "web_agent", "mcp", "ucp", "poppy", "poppy_browser"] as const;
export type Channel = (typeof CHANNELS)[number];

/** Who did it. `user` is an Auth0 sub; the rest are aliases that may later be linked to a user. */
export const SUBJECT_TYPES = ["user", "anon", "poppy_user", "ucp_guest", "mcp_guest"] as const;
export type SubjectType = (typeof SUBJECT_TYPES)[number];
export interface Subject {
  type: SubjectType;
  id: string;
}

export const CART_OWNER_TYPES = ["user", "anon", "poppy", "agent"] as const;
export type CartOwnerType = (typeof CART_OWNER_TYPES)[number];
export interface CartOwner {
  type: CartOwnerType;
  id: string;
}

export const ORDER_STATUSES = ["pending_payment", "paid", "scheduled", "planted", "cancelled", "refunded"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const CHECKOUT_STATUSES = ["incomplete", "requires_escalation", "ready_for_complete", "completed", "canceled"] as const;
export type CheckoutStatus = (typeof CHECKOUT_STATUSES)[number];

export const INTERACTION_ACTIONS = [
  "catalog.search",
  "product.view",
  "cart.add",
  "cart.update",
  "cart.remove",
  "checkout.start",
  "checkout.escalated",
  "payment.completed",
  "order.view",
  "account.linked",
  "browser.joined",
  "feedback.sent",
] as const;
export type InteractionAction = (typeof INTERACTION_ACTIONS)[number];

/** Scopes on the Store API (see PLAN.md, Auth0 → Resource servers). */
export const SCOPES = {
  cartWrite: "cart:write",
  ordersRead: "orders:read",
  ordersWrite: "orders:write",
  historyRead: "history:read",
  poppyBrowserSignIn: "poppy:browser-sign-in",
} as const;

export const MAX_QUANTITY = 100;
export const MAX_GIFT_NOTE = 280;
export const MAX_RECIPIENT_NAME = 80;

/** What a client may send to put a tree in the cart. */
export const AddCartItemSchema = z.object({
  /** a product id (`prd_…`) or slug */
  product: z.string().min(1).max(100),
  quantity: z.number().int().min(1).max(MAX_QUANTITY),
  gift_note: z.string().trim().max(MAX_GIFT_NOTE).optional(),
  recipient_name: z.string().trim().max(MAX_RECIPIENT_NAME).optional(),
});
export type AddCartItem = z.infer<typeof AddCartItemSchema>;

export const UpdateCartItemSchema = z
  .object({
    quantity: z.number().int().min(1).max(MAX_QUANTITY).optional(),
    gift_note: z.string().trim().max(MAX_GIFT_NOTE).nullable().optional(),
    recipient_name: z.string().trim().max(MAX_RECIPIENT_NAME).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "nothing to update" });
export type UpdateCartItem = z.infer<typeof UpdateCartItemSchema>;

/** Optional buyer details. Stripe Checkout collects the email anyway. */
export const BuyerSchema = z.object({
  name: z.string().trim().max(120).optional(),
  email: z.string().trim().email().max(254).optional(),
});
export type Buyer = z.infer<typeof BuyerSchema>;

export interface Product {
  id: string;
  slug: string;
  name: string;
  botanical_name: string;
  short_description: string;
  description_md: string;
  price_cents: number;
  currency: "AUD";
  image_url: string | null;
  image_alt: string | null;
  image_credit: string | null;
  attributes: Record<string, unknown>;
}

export interface CartLine {
  id: string;
  product_id: string;
  slug: string;
  name: string;
  image_url: string | null;
  unit_price_cents: number;
  quantity: number;
  line_total_cents: number;
  gift_note: string | null;
  recipient_name: string | null;
}

export interface Totals {
  /** excludes GST */
  subtotal_cents: number;
  /** the GST included in the total: 1/11 */
  gst_cents: number;
  /** what the buyer pays, GST-inclusive */
  total_cents: number;
  currency: "AUD";
}

export interface Cart extends Totals {
  id: string;
  items: CartLine[];
}

/** Prices are GST-inclusive, so GST is one eleventh of the total. */
export function totalsFromGross(grossCents: number): Totals {
  const gst = Math.round(grossCents / 11);
  return { subtotal_cents: grossCents - gst, gst_cents: gst, total_cents: grossCents, currency: "AUD" };
}

export function formatAud(cents: number): string {
  return new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" }).format(cents / 100);
}

export interface OrderItem {
  product_id: string;
  product_name: string;
  botanical_name: string;
  unit_price_cents: number;
  quantity: number;
  gift_note: string | null;
  recipient_name: string | null;
}

export interface Order extends Totals {
  id: string;
  status: OrderStatus;
  channel: Channel | string;
  agent_id: string | null;
  /** The name and email on the order, for a signed-in buyer as for a guest. */
  buyer: { name: string | null; email: string | null };
  /** Kept for existing readers: the same values as `buyer`, whoever bought. Read `buyer` instead. */
  guest_email: string | null;
  guest_name: string | null;
  /** The checkout this order came from, and that checkout's cart (the cart itself is closed once paid). */
  checkout_id: string | null;
  cart_id: string | null;
  invoice_pdf_url: string | null;
  paid_at: string | null;
  created_at: string;
  items: OrderItem[];
}

export interface InteractionRow {
  id: string;
  occurred_at: string;
  channel: Channel;
  agent_id: string | null;
  agent_name: string | null;
  verified: boolean;
  signed_in: boolean;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  summary: string;
}

export interface Page<T> {
  items: T[];
  /** pass back as `cursor` for the next page; null at the end */
  next_cursor: string | null;
}

/** Errors the domain raises on purpose. Adapters map `code` to their own wire format. */
export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
  ) {
    super(message);
    this.name = "DomainError";
  }
}
