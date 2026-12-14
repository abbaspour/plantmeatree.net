import { describe, expect, it } from "vitest";
import { TokenServiceError, auth0TokenService } from "../src/auth0-tokens.js";
import type { Env } from "../src/env.js";
import { clearExchangeCache, exchangeScope, storeTokenOnBehalfOf } from "../src/mcp/obo.js";
import { renderInvoice } from "../src/email/templates.js";
import { formEncode, sessionParams, assertTestMode } from "../src/stripe/client.js";
import { signStripePayload, verifyStripeSignature } from "../src/stripe/webhook.js";
import { signToken, verifyToken } from "../src/tokens.js";

describe("Stripe signatures", () => {
  const secret = "whsec_unit";
  const payload = '{"id":"evt_1"}';

  it("accepts a good signature and rejects tampering", async () => {
    const header = await signStripePayload(payload, secret);
    expect(await verifyStripeSignature(payload, header, secret)).toBe(true);
    expect(await verifyStripeSignature(payload + " ", header, secret)).toBe(false);
    expect(await verifyStripeSignature(payload, header, "whsec_other")).toBe(false);
  });

  it("accepts any one of several v1 signatures, as during a secret roll", async () => {
    const good = await signStripePayload(payload, secret);
    const withOld = `${good},v1=${"0".repeat(64)}`;
    expect(await verifyStripeSignature(payload, withOld, secret)).toBe(true);
  });

  it("enforces the time window", async () => {
    const now = 1_800_000_000;
    const header = await signStripePayload(payload, secret, now - 301);
    expect(await verifyStripeSignature(payload, header, secret, 300, now)).toBe(false);
    expect(await verifyStripeSignature(payload, await signStripePayload(payload, secret, now - 299), secret, 300, now)).toBe(true);
    expect(await verifyStripeSignature(payload, await signStripePayload(payload, secret, now + 400), secret, 300, now)).toBe(false);
  });

  it("rejects malformed headers without throwing", async () => {
    for (const bad of [null, "", "garbage", "t=abc,v1=00", "t=1", "v1=00", "t=1,v1=zz", "t=1,v1=0"]) {
      expect(await verifyStripeSignature(payload, bad, secret)).toBe(false);
    }
  });
});

describe("signed links", () => {
  it("only work for the purpose and subject they were made for", async () => {
    const t = await signToken("secret", "order", "PMT-2026-000001");
    expect(await verifyToken("secret", "order", "PMT-2026-000001", t)).toBe(true);
    expect(await verifyToken("secret", "order", "PMT-2026-000002", t)).toBe(false);
    expect(await verifyToken("secret", "cart", "PMT-2026-000001", t)).toBe(false);
    expect(await verifyToken("other", "order", "PMT-2026-000001", t)).toBe(false);
    expect(await verifyToken("secret", "order", "PMT-2026-000001", "")).toBe(false);
    expect(await verifyToken("secret", "order", "PMT-2026-000001", "!!!")).toBe(false);
  });
});

describe("Stripe requests", () => {
  it("form-encodes line items with bracketed keys", () => {
    const body = new URLSearchParams(
      formEncode(
        sessionParams({
          checkoutId: "chk_1",
          successUrl: "https://x/ok",
          cancelUrl: "https://x/no",
          expiresAt: 1_800_000_000,
          customerEmail: undefined,
          lines: [{ name: "Waratah", description: "Gift", unitAmountCents: 3500, quantity: 2 }],
        }),
      ),
    );
    expect(body.get("mode")).toBe("payment");
    expect(body.get("line_items[0][price_data][currency]")).toBe("aud");
    expect(body.get("line_items[0][price_data][unit_amount]")).toBe("3500");
    expect(body.get("line_items[0][quantity]")).toBe("2");
    expect(body.get("invoice_creation[enabled]")).toBe("true");
    expect(body.get("metadata[checkout_id]")).toBe("chk_1");
    expect(body.has("customer_email")).toBe(false);
  });

  it("refuses a live key", () => {
    expect(() => assertTestMode("sk_live_abc")).toThrow(/test-mode only/);
    expect(() => assertTestMode("sk_test_abc")).not.toThrow();
    expect(() => assertTestMode("rk_test_abc")).not.toThrow();
  });
});

describe("invoice wording", () => {
  it("says tax invoice, with the ABN and the GST amount, as Australian invoices must", () => {
    const { subject, text } = renderInvoice(
      {
        id: "PMT-2026-000007",
        status: "paid",
        channel: "web",
        agent_id: null,
        buyer: { name: null, email: null },
        checkout_id: null,
        cart_id: null,
        guest_email: null,
        guest_name: null,
        invoice_pdf_url: null,
        paid_at: "2026-12-02T01:02:03.000Z",
        created_at: "2026-12-02T01:02:03.000Z",
        subtotal_cents: 2636,
        gst_cents: 264,
        total_cents: 2900,
        currency: "AUD",
        items: [{ product_id: "p", product_name: "Smooth-barked Apple", botanical_name: "Angophora costata", unit_price_cents: 2900, quantity: 1, gift_note: null, recipient_name: null }],
      },
      { businessName: "plantmeatree", abn: "12 345 678 901", orderUrl: "https://x/o", invoicePdfUrl: null },
    );
    expect(subject).toContain("Tax invoice PMT-2026-000007");
    expect(text).toContain("ABN 12 345 678 901");
    expect(text).toContain("GST (included in the total): $2.64");
  });
});

describe("Auth0 token requests (src/auth0-tokens.ts)", () => {
  const env = {
    AUTH_ISSUER: "https://auth.example.test/",
    API_AUDIENCE: "https://store.example.test",
    MCP_OBO_CLIENT_ID: "obo-id",
    MCP_OBO_CLIENT_SECRET: "obo-secret",
    MCP_GUEST_CLIENT_ID: "guest-id",
    MCP_GUEST_CLIENT_SECRET: "guest-secret",
  } as unknown as Env;
  const recorder = (status = 200, body: unknown = { access_token: "at", expires_in: 600 }) => {
    const seen: Array<{ url: string; body: Record<string, string> }> = [];
    const fetchImpl = (async (url: URL, init: RequestInit) => {
      seen.push({ url: String(url), body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
    return { seen, fetchImpl };
  };

  it("asks for an On-Behalf-Of exchange as Auth0 documents it, for the Store API", async () => {
    const { seen, fetchImpl } = recorder();
    expect(await auth0TokenService(env, fetchImpl).onBehalfOf("subject.jwt", "cart:write")).toEqual({ accessToken: "at", expiresIn: 600 });
    expect(seen).toEqual([
      {
        url: "https://auth.example.test/oauth/token",
        body: {
          grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
          client_id: "obo-id",
          client_secret: "obo-secret",
          subject_token: "subject.jwt",
          subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
          requested_token_type: "urn:ietf:params:oauth:token-type:access_token",
          audience: "https://store.example.test",
          scope: "cart:write",
        },
      },
    ]);
  });

  it("starts a guest's anonymous session for the Store API with the guest client", async () => {
    const { seen, fetchImpl } = recorder();
    await auth0TokenService(env, fetchImpl).anonymousSession("cart:write");
    expect(seen[0]).toEqual({ url: "https://auth.example.test/anonymous/token", body: { client_id: "guest-id", client_secret: "guest-secret", audience: "https://store.example.test", scope: "cart:write" } });
  });

  it("reports Auth0's error, and tells a lapsed sign-in from our own trouble", async () => {
    const { fetchImpl } = recorder(403, { error: "invalid_grant", error_description: "expired" });
    const e = await auth0TokenService(env, fetchImpl).onBehalfOf("x", "openid").catch((err: unknown) => err);
    expect(e).toBeInstanceOf(TokenServiceError);
    expect(e).toMatchObject({ code: "invalid_grant", status: 403, needsSignIn: true });
    const unset = await auth0TokenService({ ...env, MCP_OBO_CLIENT_SECRET: undefined }, fetchImpl).onBehalfOf("x", "openid").catch((err: unknown) => err);
    expect(unset).toMatchObject({ code: "not_configured", needsSignIn: false });
  });
});

describe("exchanged tokens (src/mcp/obo.ts)", () => {
  const issue = (scope: string, expiresIn = 3600) => {
    let n = 0;
    const tokens = {
      calls: () => n,
      async onBehalfOf(_s: string, asked: string) {
        n++;
        // an unsigned JWT is enough: only its scope is read here
        const payload = btoa(JSON.stringify({ scope: scope || asked, n })).replace(/=+$/, "");
        return { accessToken: `e30.${payload}.sig`, expiresIn };
      },
      async anonymousSession() {
        throw new Error("unused");
      },
    };
    return tokens;
  };

  it("asks only for the store scopes, or openid when there are none", () => {
    expect(exchangeScope(["openid", "profile", "offline_access", "cart:write", "history:read"])).toBe("cart:write history:read");
    expect(exchangeScope(["openid"])).toBe("openid");
  });

  it("reuses a token until shortly before it, or the MCP token, expires", async () => {
    clearExchangeCache();
    const t = issue("");
    const now = 1_800_000_000_000;
    const subject = { raw: "mcp.token.a", scopes: ["cart:write"], exp: now / 1000 + 600 };
    const first = await storeTokenOnBehalfOf(t, subject, now);
    expect(await storeTokenOnBehalfOf(t, subject, now + 60_000)).toBe(first);
    expect(t.calls()).toBe(1);
    // the MCP token lapses in 10 minutes, before the exchanged one: the cache follows the earlier
    await storeTokenOnBehalfOf(t, subject, now + 590_000);
    expect(t.calls()).toBe(2);
  });

  it("won't use a token wider than what was asked for", async () => {
    clearExchangeCache();
    await expect(storeTokenOnBehalfOf(issue("cart:write orders:read"), { raw: "mcp.token.b", scopes: ["cart:write"], exp: null })).rejects.toMatchObject({ code: "scope_widened" });
  });
});
