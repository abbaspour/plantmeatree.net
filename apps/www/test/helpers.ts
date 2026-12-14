import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { SignJWT, createLocalJWKSet, decodeJwt, exportJWK, generateKeyPair } from "jose";
import { type IssuedToken, type TokenService, TokenServiceError } from "../src/auth0-tokens.js";
import type { Mailer, Message } from "../src/email/mailer.js";
import { createApp } from "../src/index.js";
import type { Deps } from "../src/deps.js";
import type { CreateSessionArgs, StripeClient } from "../src/stripe/client.js";
import { signStripePayload } from "../src/stripe/webhook.js";

export const ISSUER = "https://auth.plantmeatree.test/";
export const AUDIENCE = "https://www.plantmeatree.test";
const NS = "https://plantmeatree.net/";

const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(publicKey)), kid: "test-key", alg: "RS256", use: "sig" };
export const jwks = createLocalJWKSet({ keys: [jwk] });

export interface TokenOptions {
  sub: string;
  scope?: string;
  anonymous?: boolean;
  anonSub?: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
  clientId?: string;
  act?: Record<string, unknown>;
  expiresIn?: string;
  audience?: string;
  issuer?: string;
  /** Auth0's grant type claim; "client-credentials" for an application's own token */
  gty?: string;
}

export async function makeToken(o: TokenOptions): Promise<string> {
  const claims: Record<string, unknown> = { scope: o.scope ?? "", client_id: o.clientId ?? "plantmeatree-web" };
  if (o.anonymous) claims.sub_profile = "urn:auth0:anonymous_user";
  if (o.anonSub) claims[`${NS}anon_sub`] = o.anonSub;
  if (o.email) claims[`${NS}email`] = o.email;
  if (o.emailVerified !== undefined) claims[`${NS}email_verified`] = o.emailVerified;
  if (o.name) claims[`${NS}name`] = o.name;
  if (o.act) claims.act = o.act;
  if (o.gty) claims.gty = o.gty;
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setSubject(o.sub)
    .setIssuer(o.issuer ?? ISSUER)
    .setAudience(o.audience ?? AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(o.expiresIn ?? "1h")
    .sign(privateKey);
}

/** An application's own token (client credentials), as Auth0 issues it: `sub` is `<client_id>@clients`. */
export const clientToken = (clientId: string, scope = "dev.ucp.shopping.checkout:manage dev.ucp.shopping.order:read") =>
  makeToken({ sub: `${clientId}@clients`, scope, clientId, gty: "client-credentials" });

let anonCounter = 0;
/** A guest: an Auth0 anonymous session that may use the cart. */
export const guestToken = (id = `anon@test-${++anonCounter}`) =>
  makeToken({ sub: id, anonymous: true, scope: "cart:write" }).then((token) => ({ id, token }));

export const userToken = (sub: string, extra: Partial<TokenOptions> = {}) =>
  makeToken({
    sub,
    scope: "cart:write orders:read orders:write history:read",
    email: `${sub.replace(/\W/g, "")}@example.com`,
    emailVerified: true,
    ...extra,
  });

export class FakeStripe implements StripeClient {
  sessions: CreateSessionArgs[] = [];
  lastSessionId: string | null = null;
  failNext = false;
  async createCheckoutSession(a: CreateSessionArgs) {
    if (this.failNext) {
      this.failNext = false;
      throw new (await import("../src/stripe/client.js")).StripeError("boom", 500);
    }
    this.sessions.push(a);
    // Unique like Stripe's: the database keeps rows between tests in a file.
    const id = `cs_test_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    this.lastSessionId = id;
    return { id, url: `https://checkout.stripe.test/${id}` };
  }
  payments: Array<{ checkoutId: string; amountCents: number; paymentMethod: string }> = [];
  /** what the next card payment does: succeed, be refused (a 402 like Stripe's), or need the buyer to confirm it */
  nextPayment: "succeed" | "decline" | "requires_action" = "succeed";
  async payWithPaymentMethod(a: { checkoutId: string; amountCents: number; paymentMethod: string }) {
    this.payments.push({ checkoutId: a.checkoutId, amountCents: a.amountCents, paymentMethod: a.paymentMethod });
    const mode = this.nextPayment;
    this.nextPayment = "succeed";
    if (mode === "decline") throw new (await import("../src/stripe/client.js")).StripeError("Your card was declined.", 402);
    return { id: `pi_test_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`, status: mode === "requires_action" ? "requires_action" : "succeeded" };
  }
  async getInvoice(id: string) {
    return { id, hostedInvoiceUrl: `https://invoice.stripe.test/${id}`, invoicePdf: `https://pay.stripe.test/${id}/pdf` };
  }
}

export const MCP_OBO_CLIENT = "mcp-obo-client";
export const MCP_GUEST_CLIENT = "mcp-guest-client";

/**
 * Auth0's token endpoints as the MCP server uses them. An exchange keeps the person (`sub`, the profile claims) and gives the
 * requested scopes, with `act` naming the MCP server's client and then the client the person used, as Auth0 does. A guest
 * session is an anonymous token started by the MCP server's guest client.
 */
export class FakeTokens implements TokenService {
  exchanges: Array<{ sub: string; scope: string }> = [];
  sessions: string[] = [];
  /** what the next exchange does instead of succeeding */
  failNext: TokenServiceError | null = null;
  /** scopes the next exchange adds that weren't asked for, as a misconfigured grant might */
  widenNext: string | null = null;

  async onBehalfOf(subjectToken: string, scope: string): Promise<IssuedToken> {
    const p = decodeJwt(subjectToken) as Record<string, unknown>;
    this.exchanges.push({ sub: String(p.sub), scope });
    const fail = this.failNext;
    this.failNext = null;
    if (fail) throw fail;
    const widen = this.widenNext;
    this.widenNext = null;
    const claims: Record<string, unknown> = {};
    for (const k of ["email", "email_verified", "name"]) if (p[`${NS}${k}`] !== undefined) claims[`${NS}${k}`] = p[`${NS}${k}`];
    const token = await new SignJWT({ ...claims, scope: widen ? `${scope} ${widen}` : scope, azp: MCP_OBO_CLIENT, act: { sub: MCP_OBO_CLIENT, act: { sub: p.client_id ?? p.azp } } })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setSubject(String(p.sub))
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(privateKey);
    return { accessToken: token, expiresIn: 3600 };
  }

  async anonymousSession(scope: string): Promise<IssuedToken> {
    const id = `anon@mcp-${crypto.randomUUID()}`;
    this.sessions.push(id);
    return { accessToken: await makeToken({ sub: id, anonymous: true, scope, clientId: MCP_GUEST_CLIENT, expiresIn: "1d" }), expiresIn: 86400 };
  }
}

export { TokenServiceError };

export class FakeMailer implements Mailer {
  sent: Message[] = [];
  failures = 0;
  async send(m: Message) {
    if (this.failures > 0) {
      this.failures--;
      throw new Error("resend is down");
    }
    this.sent.push(m);
  }
}

export interface Harness {
  stripe: FakeStripe;
  mailer: FakeMailer;
  tokens: FakeTokens;
  deps: Deps;
  call(path: string, init?: RequestInit & { token?: string; json?: unknown; headers?: Record<string, string> }): Promise<Response>;
}

/** An app wired to fakes. `call` runs a request and waits for background writes (history, email) to finish. */
export function harness(): Harness {
  const stripe = new FakeStripe();
  const mailer = new FakeMailer();
  const tokens = new FakeTokens();
  const deps: Deps = { jwks, stripe, mailer, tokens };
  const app = createApp(deps);
  return {
    stripe,
    mailer,
    tokens,
    deps,
    async call(path, init = {}) {
      const { token, json, headers, ...rest } = init;
      const h = new Headers(headers);
      if (token) h.set("authorization", `Bearer ${token}`);
      let body = rest.body;
      if (json !== undefined) {
        body = JSON.stringify(json);
        h.set("content-type", "application/json");
      }
      const ctx = createExecutionContext();
      const res = await app.fetch(new Request(`https://www.plantmeatree.test${path}`, { ...rest, headers: h, body }), env, ctx);
      await waitOnExecutionContext(ctx);
      return res;
    },
  };
}

/** A signed `checkout.session.completed` event for a checkout. */
export async function paidEvent(checkoutId: string, opts: { eventId?: string; email?: string; name?: string; paymentIntent?: string } = {}) {
  const body = JSON.stringify({
    id: opts.eventId ?? `evt_${crypto.randomUUID()}`,
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_test_1",
        payment_status: "paid",
        payment_intent: opts.paymentIntent ?? `pi_${crypto.randomUUID().slice(0, 8)}`,
        invoice: "in_test_1",
        client_reference_id: checkoutId,
        metadata: { checkout_id: checkoutId },
        customer_details: { email: opts.email ?? "buyer@example.com", name: opts.name ?? "Sam Buyer" },
      },
    },
  });
  return { body, signature: await signStripePayload(body, env.STRIPE_WEBHOOK_SECRET) };
}

export { env };
