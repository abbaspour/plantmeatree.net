import type { CartView, InteractionRow, Order, Product } from "../lib/types.js";

export const waratah: Product = {
  id: "prd_waratah",
  slug: "waratah",
  name: "Waratah",
  botanical_name: "Telopea speciosissima",
  short_description: "The crimson emblem of New South Wales.",
  description_md: "A **bold** flower.\n\nGrows on sandstone.",
  price_cents: 3500,
  currency: "AUD",
  image_url: "/images/trees/waratah.jpg",
  image_alt: "A crimson Waratah flower head",
  image_credit: "Photo: Someone, CC BY 2.0, via Wikimedia Commons",
  attributes: { mature_height_m: "2-4", flowering: "crimson flower heads, September to November", sun: "morning sun" },
};

export const banksia: Product = {
  ...waratah,
  id: "prd_banksia",
  slug: "coast-banksia",
  name: "Coast Banksia",
  botanical_name: "Banksia integrifolia",
  price_cents: 2200,
  attributes: { mature_height_m: "5-15", flowering: "pale yellow spikes, autumn to winter" },
};

export const cartWith = (lines: Array<Partial<CartView["items"][number]>>): CartView => {
  const items = lines.map((l, n) => ({
    id: `itm_${n}`,
    product_id: "prd_waratah",
    slug: "waratah",
    name: "Waratah",
    image_url: "/images/trees/waratah.jpg",
    unit_price_cents: 3500,
    quantity: 1,
    line_total_cents: 3500,
    gift_note: null,
    recipient_name: null,
    ...l,
  }));
  const total = items.reduce((n, i) => n + i.line_total_cents, 0);
  const gst = Math.round(total / 11);
  return { id: "crt_1", items, subtotal_cents: total - gst, gst_cents: gst, total_cents: total, currency: "AUD" };
};

export const historyRow = (over: Partial<InteractionRow> = {}): InteractionRow => ({
  id: "int_1",
  occurred_at: "2026-12-03T01:00:00.000Z",
  channel: "web",
  agent_id: null,
  agent_name: null,
  verified: false,
  signed_in: true,
  action: "cart.add",
  resource_type: "product",
  resource_id: "prd_waratah",
  summary: "Added 1 × Waratah",
  ...over,
});

export const paidOrder: Order = {
  id: "PMT-2026-000001",
  status: "paid",
  channel: "web",
  agent_id: null,
  buyer: { name: null, email: null },
  checkout_id: null,
  cart_id: null,
  guest_email: null,
  guest_name: null,
  invoice_pdf_url: "https://pay.stripe.test/invoice.pdf",
  paid_at: "2026-12-03T01:00:00.000Z",
  created_at: "2026-12-03T00:55:00.000Z",
  subtotal_cents: 6364,
  gst_cents: 636,
  total_cents: 7000,
  currency: "AUD",
  items: [
    { product_id: "prd_waratah", product_name: "Waratah", botanical_name: "Telopea speciosissima", unit_price_cents: 3500, quantity: 2, gift_note: "Happy birthday", recipient_name: "Mum" },
  ],
};
