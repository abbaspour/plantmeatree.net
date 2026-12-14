/** A small Stripe client over `fetch`: only what the shop uses. Test mode only, for now. */

export interface CheckoutLine {
  name: string;
  description?: string;
  unitAmountCents: number;
  quantity: number;
}

export interface CreateSessionArgs {
  checkoutId: string;
  lines: CheckoutLine[];
  customerEmail?: string;
  successUrl: string;
  cancelUrl: string;
  /** unix seconds; Stripe allows 30 minutes to 24 hours */
  expiresAt: number;
}

export interface StripeInvoice {
  id: string;
  hostedInvoiceUrl: string | null;
  invoicePdf: string | null;
}

export interface PayArgs {
  checkoutId: string;
  amountCents: number;
  /** a Stripe PaymentMethod id the platform collected, such as `pm_card_visa` */
  paymentMethod: string;
  receiptEmail?: string;
}

export interface StripeClient {
  createCheckoutSession(args: CreateSessionArgs): Promise<{ id: string; url: string }>;
  /** Charges a PaymentMethod now, on the server (UCP's delegated payment). `status` is Stripe's PaymentIntent status. */
  payWithPaymentMethod(args: PayArgs): Promise<{ id: string; status: string }>;
  getInvoice(id: string): Promise<StripeInvoice>;
}

export class StripeError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "StripeError";
  }
}

/** Stripe takes form-encoded bodies with bracketed keys: `line_items[0][quantity]=2`. */
export function formEncode(params: Record<string, string | number | boolean | undefined>): string {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) body.append(k, String(v));
  return body.toString();
}

export function sessionParams(a: CreateSessionArgs): Record<string, string | number | boolean | undefined> {
  const p: Record<string, string | number | boolean | undefined> = {
    mode: "payment",
    success_url: a.successUrl,
    cancel_url: a.cancelUrl,
    client_reference_id: a.checkoutId,
    customer_email: a.customerEmail,
    expires_at: a.expiresAt,
    "invoice_creation[enabled]": true,
    "metadata[checkout_id]": a.checkoutId,
    "payment_intent_data[metadata][checkout_id]": a.checkoutId,
  };
  a.lines.forEach((l, i) => {
    p[`line_items[${i}][quantity]`] = l.quantity;
    p[`line_items[${i}][price_data][currency]`] = "aud";
    p[`line_items[${i}][price_data][unit_amount]`] = l.unitAmountCents;
    p[`line_items[${i}][price_data][product_data][name]`] = l.name.slice(0, 250);
    if (l.description) p[`line_items[${i}][price_data][product_data][description]`] = l.description.slice(0, 500);
  });
  return p;
}

export function stripeClient(secretKey: string, fetchImpl: typeof fetch = fetch): StripeClient {
  async function call<T>(method: string, path: string, body?: string, idempotencyKey?: string): Promise<T> {
    const res = await fetchImpl(`https://api.stripe.com/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${secretKey}`,
        ...(body ? { "content-type": "application/x-www-form-urlencoded" } : {}),
        ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
      },
      body,
    });
    const data = (await res.json()) as T & { error?: { message?: string } };
    if (!res.ok) throw new StripeError(data.error?.message ?? `Stripe returned HTTP ${res.status}`, res.status);
    return data;
  }

  return {
    async createCheckoutSession(a) {
      const s = await call<{ id: string; url: string }>(
        "POST",
        "/checkout/sessions",
        formEncode(sessionParams(a)),
        // The same checkout always maps to the same session while its totals don't change.
        `checkout-${a.checkoutId}-${a.lines.map((l) => `${l.unitAmountCents}x${l.quantity}`).join("-")}`,
      );
      return { id: s.id, url: s.url };
    },
    async payWithPaymentMethod(a) {
      const pi = await call<{ id: string; status: string }>(
        "POST",
        "/payment_intents",
        formEncode({
          amount: a.amountCents,
          currency: "aud",
          payment_method: a.paymentMethod,
          confirm: true,
          "automatic_payment_methods[enabled]": true,
          "automatic_payment_methods[allow_redirects]": "never",
          receipt_email: a.receiptEmail,
          "metadata[checkout_id]": a.checkoutId,
        }),
        `ucp-pay-${a.checkoutId}-${a.amountCents}`,
      );
      return { id: pi.id, status: pi.status };
    },
    async getInvoice(id) {
      const inv = await call<{ id: string; hosted_invoice_url: string | null; invoice_pdf: string | null }>("GET", `/invoices/${encodeURIComponent(id)}`);
      return { id: inv.id, hostedInvoiceUrl: inv.hosted_invoice_url, invoicePdf: inv.invoice_pdf };
    },
  };
}

/**
 * What every response says about Stripe's mode (`livemode`, as Stripe's own objects do). It is a constant because the only
 * keys this build accepts are test keys (`assertTestMode`): an agent can read it as proof that nothing it does here charges a card.
 */
export const LIVEMODE = false;

/** Test keys only: while we build, nothing may charge a real card. */
export function assertTestMode(secretKey: string): void {
  if (!secretKey.startsWith("sk_test_") && !secretKey.startsWith("rk_test_")) {
    throw new StripeError("refusing to use a live Stripe key: this build is test-mode only", 500);
  }
}
