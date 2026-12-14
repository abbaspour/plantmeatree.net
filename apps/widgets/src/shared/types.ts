/** The data the tools return in `structuredContent` (see apps/www/src/mcp/results.ts). */

export interface Tree {
  id: string;
  slug: string;
  name: string;
  botanical_name: string;
  short_description: string;
  price_cents: number;
  price: string;
  image_url: string | null;
  image_alt: string | null;
  url: string;
}

export interface TreeDetail extends Tree {
  description: string;
  attributes: Record<string, unknown>;
  image_credit: string | null;
}

export interface CartLine {
  item_id: string;
  slug: string;
  name: string;
  quantity: number;
  unit_price: string;
  line_total_cents: number;
  line_total: string;
  image_url: string | null;
  gift_note: string | null;
  recipient_name: string | null;
}

export interface Cart {
  id: string | null;
  items: CartLine[];
  tree_count: number;
  subtotal: string;
  gst: string;
  total_cents: number;
  total: string;
  currency: "AUD";
}

export interface OrderItem {
  name: string;
  botanical_name: string;
  quantity: number;
  unit_price: string;
  gift_note: string | null;
  recipient_name: string | null;
}

export interface Order {
  id: string;
  status: string;
  channel: string;
  paid_at: string | null;
  created_at: string;
  total: string;
  gst: string;
  invoice_pdf_url: string | null;
  url: string;
  items: OrderItem[];
}

export interface CatalogData {
  trees: Tree[];
  query: string | null;
  /** present when the person's cart_token was passed along, so adding from this page uses their cart */
  cart_token?: string | null;
}
export interface ProductData {
  tree: TreeDetail;
  cart_token?: string | null;
}
export interface CartData {
  cart: Cart;
  cart_token: string | null;
  guest: boolean;
}
export interface CheckoutData {
  checkout_id: string;
  payment_url: string;
  cart: Cart;
  cart_token: string | null;
  expires_at: string;
}
export interface OrdersData {
  orders: Order[];
}
