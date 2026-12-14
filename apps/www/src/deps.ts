import type { JWTVerifyGetKey } from "jose";
import type { TokenService } from "./auth0-tokens.js";
import type { Mailer } from "./email/mailer.js";
import type { StripeClient } from "./stripe/client.js";

/**
 * Everything the app reaches outside D1 for. Production builds these from `Env`; tests pass fakes,
 * so no test calls Stripe, Resend or Auth0.
 */
export interface Deps {
  /** verifies access tokens; defaults to the issuer's JWKS */
  jwks?: JWTVerifyGetKey;
  stripe?: StripeClient;
  mailer?: Mailer;
  /** gets Store API tokens from Auth0 for the MCP server (token exchange, guest sessions); defaults to Auth0 itself */
  tokens?: TokenService;
  /** how we reach other sites (a platform's profile, its webhook); tests pass a fake */
  fetch?: typeof fetch;
}
