import type { Deps } from "./deps.js";
import type { Env } from "./env.js";
import { assertTestMode, stripeClient, type StripeClient } from "./stripe/client.js";

/** The Stripe client for this request: a fake in tests, the real one (test mode only) otherwise. */
export function stripeFrom(env: Env, deps: Deps): StripeClient {
  if (deps.stripe) return deps.stripe;
  assertTestMode(env.STRIPE_SECRET_KEY);
  return stripeClient(env.STRIPE_SECRET_KEY);
}
