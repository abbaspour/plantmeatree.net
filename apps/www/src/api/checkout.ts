import { BuyerSchema, SCOPES } from "@plantmeatree/shared";
import { Hono } from "hono";
import { z } from "zod";
import { checkoutStatus, startPayment } from "../actions/checkout.js";
import type { AppEnv } from "../app-context.js";
import { requireScopes } from "../auth.js";
import { apiError, json } from "../http.js";
import { LIVEMODE, StripeError } from "../stripe/client.js";
import { actorOf, parseBody } from "./util.js";

export const checkout = new Hono<AppEnv>();
checkout.use("*", requireScopes(SCOPES.cartWrite));

const StartSchema = z.object({ buyer: BuyerSchema.optional() });

/**
 * Freezes the cart into a checkout and returns the Stripe Checkout URL. Starting a checkout charges
 * nothing: the person pays on Stripe's page, so a guest or an agent may start one with `cart:write`.
 */
checkout.post("/", async (c) => {
  const { buyer } = await parseBody(c, StartSchema, { optional: true });

  let started;
  try {
    started = await startPayment(actorOf(c), buyer);
  } catch (e) {
    if (e instanceof StripeError) {
      console.error("stripe checkout failed", e.status, e.message);
      return apiError(502, "payment_provider_error", "we could not reach the payment provider; please try again");
    }
    throw e;
  }
  const { record, url, cart } = started;
  return json(
    {
      checkout: {
        id: record.id,
        cart_id: record.cart_id,
        status: record.status,
        livemode: LIVEMODE,
        subtotal_cents: record.subtotal_cents,
        gst_cents: record.gst_cents,
        total_cents: record.total_cents,
        currency: "AUD",
        expires_at: record.expires_at,
      },
      // what was frozen into it, as the person will see it on the payment page
      cart,
      url,
    },
    201,
    { "cache-control": "no-store" },
  );
});

/** The success page polls this until the Stripe webhook has made the order. */
checkout.get("/:id", async (c) => {
  const status = await checkoutStatus(actorOf(c), c.req.param("id"));
  if (!status) return apiError(404, "checkout_not_found");
  const { record, order } = status;
  return json(
    { checkout: { id: record.id, cart_id: record.cart_id, status: record.status, livemode: LIVEMODE, total_cents: record.total_cents, currency: "AUD" }, order },
    200,
    { "cache-control": "no-store" },
  );
});
