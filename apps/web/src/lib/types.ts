import type { Cart, Product } from "@plantmeatree/shared";

export type { InteractionRow, Order, OrderStatus, Page, Product } from "@plantmeatree/shared";

/** An empty cart has no id yet: looking at a cart doesn't create one. */
export type CartView = Omit<Cart, "id"> & { id: string | null };

export const EMPTY_CART: CartView = {
  id: null,
  items: [],
  subtotal_cents: 0,
  gst_cents: 0,
  total_cents: 0,
  currency: "AUD",
};

export interface AccountUser {
  sub: string;
  email: string | null;
  email_verified: boolean;
  name: string | null;
  created_at: string;
}

export interface CheckoutStart {
  checkout: { id: string; status: string; total_cents: number; currency: "AUD"; expires_at: string };
  /** the Stripe Checkout page */
  url: string;
}

export interface CheckoutStatus {
  checkout: { id: string; status: string; total_cents: number; currency: "AUD" };
  /** present once Stripe has confirmed payment and the order exists */
  order: { id: string; url: string } | null;
}

/** Attributes the catalogue uses. All optional: a tree may omit any of them. */
export interface TreeAttributes {
  mature_height_m?: string;
  growth_rate?: string;
  native_region?: string;
  flowering?: string;
  planting_season?: string;
  sun?: string;
  soil?: string;
  wildlife?: string[];
  co2_kg_20y?: number;
}

export function attributesOf(p: Product): TreeAttributes {
  return (p.attributes ?? {}) as TreeAttributes;
}
