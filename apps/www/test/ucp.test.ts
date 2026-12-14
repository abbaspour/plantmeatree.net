import { beforeEach, describe, expect, it } from "vitest";
import { clientToken, env, harness, makeToken, userToken } from "./helpers.js";
import { runCron } from "../src/cron.js";
import { clearPlatformCache } from "../src/ucp/platform.js";

const ORIGIN = "https://www.plantmeatree.test";
const h = harness();

/** The business key, as the deployment's secret holds it. */
const business = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
env.UCP_SIGNING_KEY = JSON.stringify(await crypto.subtle.exportKey("jwk", business.privateKey));

const b64 = (bytes: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const digestOf = async (body: string) => `sha-256=:${b64(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body)))}:`;

/** A UCP platform for the tests: its profile, its keys, and a webhook address that records what it is sent. */
class Platform {
  readonly url: string;
  signingKey!: CryptoKey;
  kid: string;
  jwk!: JsonWebKey;
  version = "2026-08-25";
  capabilities: Record<string, unknown> | null = null;
  webhookStatus = 200;
  webhooks: Array<{ headers: Headers; body: string }> = [];
  profileStatus = 200;
  profileBody: string | null = null;
  /** how we called the platform's own site: redirects must never be followed */
  inits: Array<{ url: string; redirect?: string }> = [];

  constructor(readonly host: string, kid = "platform-2026") {
    this.url = `https://${host}/.well-known/ucp`;
    this.kid = kid;
  }

  async init(): Promise<this> {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    this.signingKey = pair.privateKey;
    this.jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: this.kid, use: "sig", alg: "ES256" } as unknown as JsonWebKey;
    return this;
  }

  profile() {
    const v = this.version;
    return {
      ucp: {
        version: v,
        capabilities: this.capabilities ?? {
          "dev.ucp.shopping.checkout": [{ version: v }],
          "dev.ucp.shopping.order": [{ version: v, config: { webhook_url: `https://${this.host}/webhooks/orders` } }],
          "dev.ucp.common.identity_linking": [{ version: v }],
        },
      },
      keys: [this.jwk],
    };
  }

  /** Reaches the platform's own site: its profile and its webhook. */
  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    this.inits.push({ url, redirect: init?.redirect });
    if (url === this.url) {
      if (this.profileStatus >= 300) return new Response(null, { status: this.profileStatus, headers: this.profileStatus < 400 ? {} : { location: "https://elsewhere.test/" } });
      return new Response(this.profileBody ?? JSON.stringify(this.profile()));
    }
    if (url === `https://${this.host}/webhooks/orders`) {
      this.webhooks.push({ headers: new Headers(init?.headers), body: String(init?.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : init?.body) });
      return new Response("{}", { status: this.webhookStatus });
    }
    return new Response("nothing here", { status: 404 });
  };

  /** A request in UCP's shape, signed over what the spec requires covering (or less, to test the gate). */
  async call(
    path: string,
    o: {
      method?: string;
      json?: unknown;
      rawBody?: string;
      idem?: string | null;
      sign?: boolean;
      cover?: string[];
      token?: string;
      key?: CryptoKey;
      kid?: string;
      headers?: Record<string, string>;
      agent?: string | null;
      tamper?: string;
    } = {},
  ): Promise<Response> {
    const method = o.method ?? (o.json !== undefined || o.rawBody !== undefined ? "POST" : "GET");
    const body = o.rawBody ?? (o.json === undefined ? "" : JSON.stringify(o.json));
    const idem = o.idem === undefined ? (method === "GET" ? null : crypto.randomUUID()) : o.idem;
    const headers: Record<string, string> = { "request-id": crypto.randomUUID(), ...o.headers };
    if (o.agent !== null) headers["ucp-agent"] = o.agent ?? `profile="${this.url}"`;
    if (idem) headers["idempotency-key"] = idem;
    if (body) {
      headers["content-type"] = "application/json";
      headers["content-digest"] = await digestOf(body);
    }
    if (o.sign !== false && o.agent !== null) {
      const names = o.cover ?? ["@method", "@authority", "@path", "ucp-agent", ...(idem ? ["idempotency-key"] : []), ...(body ? ["content-digest", "content-type"] : [])];
      const value = (n: string) => (n === "@method" ? method : n === "@authority" ? "www.plantmeatree.test" : n === "@path" ? path.split("?")[0]! : headers[n]!);
      const params = `(${names.map((n) => `"${n}"`).join(" ")});keyid="${o.kid ?? this.kid}"`;
      const base = [...names.map((n) => `"${n}": ${value(n)}`), `"@signature-params": ${params}`].join("\n");
      const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, o.key ?? this.signingKey, new TextEncoder().encode(base));
      headers["signature-input"] = `sig1=${params}`;
      headers.signature = `sig1=:${b64(sig)}:`;
    }
    h.deps.fetch = this.fetch;
    return h.call(path, { method, body: o.tamper ?? (body || undefined), headers, token: o.token });
  }
}

const gemini = await new Platform("gemini.test").init();
const other = await new Platform("other.test", "other-2026").init();

/** A fake that routes to whichever platform the test is using, so webhooks and profiles of both can be reached. */
function route() {
  h.deps.fetch = (input, init) => (String(input).includes("other.test") ? other.fetch(input, init) : gemini.fetch(input, init));
}

beforeEach(() => {
  clearPlatformCache();
  gemini.webhooks = [];
  gemini.webhookStatus = 200;
  gemini.capabilities = null;
  gemini.version = "2026-08-25";
  gemini.profileStatus = 200;
  gemini.profileBody = null;
  h.stripe.nextPayment = "succeed";
  route();
});

const lines = (...l: Array<[string, number]>) => ({ line_items: l.map(([id, quantity]) => ({ item: { id }, quantity })) });
type Checkout = {
  ucp: { version: string; status?: string; capabilities: Record<string, unknown>; payment_handlers?: Record<string, unknown> };
  id: string;
  status: string;
  currency: string;
  line_items: Array<{ id: string; item: { id: string; title: string; price: number }; quantity: number; totals: unknown[] }>;
  totals: Array<{ type: string; amount: number }>;
  messages?: Array<{ code: string; type: string; severity?: string; path?: string; content: string }>;
  continue_url?: string;
  order?: { id: string; permalink_url: string };
  buyer?: Record<string, string>;
  links: unknown[];
};
const create = async (p: Platform = gemini, json: unknown = lines(["smooth-barked-apple", 2], ["coast-banksia", 1]), o: Parameters<Platform["call"]>[1] = {}) => {
  const res = await p.call("/ucp/checkout-sessions", { json, ...o });
  return { res, body: (await res.json()) as Checkout };
};

const history = async (subjectId?: string) =>
  (await env.DB.prepare(`SELECT channel, verified, signed_in, action, subject_type, subject_id, agent_name, agent_id FROM interactions ${subjectId ? "WHERE subject_id = ?1" : ""} ORDER BY rowid`).bind(...(subjectId ? [subjectId] : [])).all()).results as Array<Record<string, unknown>>;

describe("the business profile", () => {
  it("says who we are, where, and how to pay, and is cacheable", async () => {
    const res = await h.call("/.well-known/ucp");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toMatch(/^public, max-age=\d+/);
    expect(res.headers.get("etag")).toBeTruthy();
    const p = (await res.json()) as {
      ucp: { version: string; services: Record<string, Array<Record<string, string>>>; capabilities: Record<string, unknown[]>; payment_handlers: Record<string, Array<Record<string, unknown>>> };
      keys: Array<Record<string, string>>;
    };
    expect(p.ucp.version).toBe("2026-08-25");
    expect(p.ucp.services["dev.ucp.shopping"]![0]).toMatchObject({ transport: "rest", endpoint: `${ORIGIN}/ucp`, version: "2026-08-25" });
    expect(Object.keys(p.ucp.capabilities).sort()).toEqual(["dev.ucp.common.identity_linking", "dev.ucp.shopping.checkout", "dev.ucp.shopping.order", "net.plantmeatree.www.diagnostics.echo"]);
    expect(p.ucp.capabilities["dev.ucp.common.identity_linking"]![0]).toMatchObject({ config: { scopes: { "dev.ucp.shopping.order:read": {} } } });
    const handler = p.ucp.payment_handlers["net.plantmeatree.www.stripe_test"]![0]!;
    // UCP binds a handler's schema to the host its name starts with: net.plantmeatree.www -> www.plantmeatree.net
    expect(handler.schema).toBe(`${ORIGIN}/ucp/handlers/stripe_test/schema.json`);
    expect(new URL(String(handler.schema)).host.split(".").reverse().join(".")).toBe("test.plantmeatree.www");
    expect(p.keys).toHaveLength(1);
    expect(p.keys[0]).toMatchObject({ kty: "EC", crv: "P-256", alg: "ES256", use: "sig" });
    expect(p.keys[0]!.kid).toBeTruthy();
    expect(JSON.stringify(p)).not.toContain('"d"'); // never the private key
  });

  it("serves the payment handler's description and schema without any UCP headers", async () => {
    const spec = await h.call("/ucp/handlers/stripe_test");
    expect(spec.status).toBe(200);
    expect(await spec.text()).toContain("pm_card_visa");
    const schema = (await (await h.call("/ucp/handlers/stripe_test/schema.json")).json()) as { name: string };
    expect(schema.name).toBe("net.plantmeatree.www.stripe_test");
  });
});

describe("knowing the platform", () => {
  it("needs a UCP-Agent naming a profile", async () => {
    const res = await gemini.call("/ucp/checkout-sessions/x", { agent: null });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid_profile_url" });
    const bad = await gemini.call("/ucp/checkout-sessions/x", { agent: "profile=http://gemini.test/.well-known/ucp" });
    expect(bad.status).toBe(400);
  });

  it("refuses profile addresses we must not fetch", async () => {
    for (const url of ["http://gemini.test/.well-known/ucp", "https://127.0.0.1/.well-known/ucp", "https://localhost/.well-known/ucp", "https://intranet/x", "https://user:pw@gemini.test/x", "https://printer.local/x", "https://gemini.test:8443/x"]) {
      const res = await gemini.call("/ucp/checkout-sessions/x", { agent: `profile="${url}"`, sign: false });
      expect(res.status, url).toBe(400);
      expect(await res.json(), url).toMatchObject({ code: "invalid_profile_url" });
    }
  });

  it("reports a profile it can't get, one that redirects, and one that isn't a profile", async () => {
    gemini.profileStatus = 503;
    expect((await gemini.call("/ucp/checkout-sessions/x", { sign: false })).status).toBe(424);
    clearPlatformCache();
    gemini.profileStatus = 302; // UCP forbids redirects on profiles, and we never follow one
    const redirected = await gemini.call("/ucp/checkout-sessions/x", { sign: false });
    expect(redirected.status).toBe(424);
    expect(await redirected.json()).toMatchObject({ code: "profile_unreachable" });
    clearPlatformCache();
    gemini.profileStatus = 200;
    gemini.profileBody = "<html>not json</html>";
    const bad = await gemini.call("/ucp/checkout-sessions/x", { sign: false });
    expect(bad.status).toBe(422);
    expect(await bad.json()).toMatchObject({ code: "profile_malformed" });
    clearPlatformCache();
    gemini.profileBody = JSON.stringify({ ucp: {} });
    expect((await gemini.call("/ucp/checkout-sessions/x", { sign: false })).status).toBe(422);
  });

  it("never follows a redirect when it fetches a profile or sends a webhook", async () => {
    gemini.inits = [];
    const { body } = await create(gemini, { ...lines(["waratah", 1]), buyer: { email: "r@example.com" } });
    await gemini.call(`/ucp/checkout-sessions/${body.id}/complete`, { json: { payment: { instruments: [{ id: "i", handler_id: "stripe_test", credential: { token: "pm_card_visa" } }] } } });
    expect(gemini.inits.length).toBeGreaterThanOrEqual(2); // the profile, then the webhook
    expect(gemini.inits.every((i) => i.redirect === "manual")).toBe(true);
  });

  it("refuses a platform on another version, and says which one we speak", async () => {
    gemini.version = "2026-01-11";
    const res = await gemini.call("/ucp/checkout-sessions/x", { sign: false });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "version_unsupported", content: expect.stringContaining("2026-08-25") });
  });

  it("answers capabilities_incompatible, with HTTP 200, when the platform doesn't do checkout", async () => {
    gemini.capabilities = { "dev.ucp.shopping.order": [{ version: "2026-08-25" }] };
    const { res, body } = await create();
    expect(res.status).toBe(200);
    expect(body.ucp.status).toBe("error");
    expect(body.messages![0]).toMatchObject({ code: "capabilities_incompatible", severity: "unrecoverable" });
  });

  it("keeps the cached profile for a minute, so a key it hasn't seen is refused rather than fetched for", async () => {
    await create(); // caches the profile
    const original = { kid: gemini.kid, jwk: gemini.jwk, signingKey: gemini.signingKey };
    const rotated = await new Platform("gemini.test", "rotated-2026").init();
    Object.assign(gemini, { kid: rotated.kid, jwk: rotated.jwk, signingKey: rotated.signingKey });
    try {
      const early = await gemini.call("/ucp/checkout-sessions", { json: lines(["waratah", 1]) });
      expect(early.status).toBe(401);
      expect(await early.json()).toMatchObject({ code: "key_not_found" });
    } finally {
      Object.assign(gemini, original);
    }
  });
});

describe("a guest checkout without a signature", () => {
  it("starts a checkout with our totals, GST said in words, and a page for the buyer to pay on", async () => {
    const { res, body } = await create(gemini, lines(["smooth-barked-apple", 2], ["coast-banksia", 1]), { sign: false });
    expect(res.status).toBe(201);
    expect(body.status).toBe("ready_for_complete");
    expect(body.currency).toBe("AUD");
    expect(body.ucp).toMatchObject({ version: "2026-08-25", capabilities: { "dev.ucp.shopping.checkout": [{ version: "2026-08-25" }] } });
    expect(body.ucp.payment_handlers).toHaveProperty("net.plantmeatree.www.stripe_test");
    expect(body.totals.map((t) => t.type)).toEqual(["subtotal", "total"]);
    expect(body.totals.at(-1)!.amount).toBe(8000);
    expect(body.line_items.map((l) => [l.item.title, l.quantity, l.totals])).toEqual([
      ["Smooth-barked Apple", 2, [{ type: "subtotal", amount: 5800 }, { type: "total", amount: 5800 }]],
      ["Coast Banksia", 1, [{ type: "subtotal", amount: 2200 }, { type: "total", amount: 2200 }]],
    ]);
    expect(body.line_items[0]!.item.price).toBe(2900);
    expect(body.links.length).toBeGreaterThan(0);
    expect(body.messages!.map((m) => m.code).sort()).toEqual(["gst_included", "identity_optional"]);
    expect(body.messages!.find((m) => m.code === "gst_included")!.content).toContain("$7.27");
    expect(body.continue_url).toMatch(new RegExp(`^${ORIGIN}/ucp/continue/${body.id}\\?t=`));
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("is recorded in the buyer's history as UCP, from Gemini, and not verified", async () => {
    const { body } = await create(gemini, lines(["waratah", 1]), { sign: false });
    const rows = (await history()).filter((r) => r.channel === "ucp");
    const mine = rows.filter((r) => r.subject_id !== null).slice(-2);
    expect(mine.map((r) => r.action)).toEqual(["cart.add", "checkout.start"]);
    expect(mine[0]).toMatchObject({ channel: "ucp", verified: 0, signed_in: 0, subject_type: "ucp_guest", agent_name: "Gemini", agent_id: gemini.url });
    expect(body.id).toBeTruthy();
  });

  it("reads the checkout back, and only for the platform that made it", async () => {
    const { body } = await create(gemini, lines(["waratah", 3]), { sign: false });
    const got = await gemini.call(`/ucp/checkout-sessions/${body.id}`, { sign: false });
    expect(((await got.json()) as Checkout).line_items[0]!.quantity).toBe(3);
    const theirs = await other.call(`/ucp/checkout-sessions/${body.id}`, { sign: false });
    expect(theirs.status).toBe(200);
    const err = (await theirs.json()) as Checkout;
    expect(err.ucp.status).toBe("error");
    expect(err.messages![0]).toMatchObject({ code: "not_found", severity: "unrecoverable" });
    const missing = (await (await gemini.call("/ucp/checkout-sessions/chk_nope", { sign: false })).json()) as Checkout;
    expect(missing.messages![0]!.code).toBe("not_found");
  });

  it("says an unknown tree is unavailable instead of failing", async () => {
    const { res, body } = await create(gemini, lines(["no-such-tree", 1]), { sign: false });
    expect(res.status).toBe(200);
    expect(body.ucp.status).toBe("error");
    expect(body.messages![0]).toMatchObject({ code: "item_unavailable", severity: "unrecoverable" });
  });

  it("rejects a malformed request with 400", async () => {
    for (const json of [{}, { line_items: [] }, { line_items: [{ item: { id: "waratah" }, quantity: 0 }] }, { line_items: [{ item: { id: "waratah" }, quantity: 101 }] }]) {
      const res = await gemini.call("/ucp/checkout-sessions", { json, sign: false });
      expect(res.status, JSON.stringify(json)).toBe(400);
      expect(await res.json()).toMatchObject({ code: "invalid_request" });
    }
    expect((await gemini.call("/ucp/checkout-sessions", { rawBody: "{not json", sign: false })).status).toBe(400);
  });

  it("sends the buyer to Stripe's page from continue_url, and not on a forged link", async () => {
    const { body } = await create(gemini, lines(["waratah", 1]), { sign: false });
    const url = new URL(body.continue_url!);
    const ok = await h.call(url.pathname + url.search, { redirect: "manual" });
    expect(ok.status).toBe(302);
    expect(ok.headers.get("location")).toMatch(/^https:\/\/checkout\.stripe\.test\/cs_test_/);
    expect(h.stripe.sessions.at(-1)).toMatchObject({ checkoutId: body.id });
    for (const path of [`${url.pathname}?t=forged`, url.pathname, `/ucp/continue/chk_other?t=${url.searchParams.get("t")}`]) {
      expect((await h.call(path, { redirect: "manual" })).status, path).toBe(404);
    }
  });
});

describe("a guest checkout with the platform's own token (client credentials)", () => {
  it("is a guest's checkout: the application behind the token is not an account", async () => {
    const token = await clientToken("gemini-client");
    const { res, body } = await create(gemini, lines(["waratah", 1]), { sign: false, token });
    expect(res.status).toBe(201);
    expect(body.messages!.map((m) => m.code)).toContain("identity_optional");
    const users = await env.DB.prepare(`SELECT count(*) AS n FROM users WHERE sub LIKE '%@clients'`).first<{ n: number }>();
    expect(users!.n).toBe(0);
    const mine = (await history()).filter((r) => r.channel === "ucp").slice(-2);
    expect(mine.map((r) => r.action)).toEqual(["cart.add", "checkout.start"]);
    expect(mine[0]).toMatchObject({ signed_in: 0, subject_type: "ucp_guest" });
  });

  it("is not enough to read an order: that needs the buyer's token or a signed request", async () => {
    const res = await gemini.call(`/ucp/orders/ORD-NOPE`, { sign: false, token: await clientToken("gemini-client") });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: "identity_required" });
  });
});

describe("signed requests", () => {
  it("are recorded as verified, and the answer is signed by us", async () => {
    const res = await gemini.call("/ucp/checkout-sessions", { json: lines(["smooth-barked-apple", 2], ["coast-banksia", 1]) });
    expect(res.status).toBe(201);
    const body = (await res.clone().json()) as Checkout;
    const row = (await history()).filter((r) => r.channel === "ucp" && r.agent_id === gemini.url).at(-1)!;
    expect(row).toMatchObject({ verified: 1, action: "checkout.start" });

    // The platform checks our signature against the keys in our profile
    const profile = (await (await h.call("/.well-known/ucp")).json()) as { keys: Array<JsonWebKey & { kid: string }> };
    const input = res.headers.get("signature-input")!;
    expect(input).toMatch(/^sig1=\("@status" "content-digest" "content-type"\);created=\d+;keyid="/);
    expect(input).toContain(`keyid="${profile.keys[0]!.kid}"`);
    const text = await res.clone().text();
    expect(res.headers.get("content-digest")).toBe(await digestOf(text));
    const params = input.slice("sig1=".length);
    const base = [`"@status": ${res.status}`, `"content-digest": ${res.headers.get("content-digest")}`, `"content-type": ${res.headers.get("content-type")}`, `"@signature-params": ${params}`].join("\n");
    const sig = Uint8Array.from(atob(/:(.*):/.exec(res.headers.get("signature")!)![1]!), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: profile.keys[0]!.x, y: profile.keys[0]!.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sig, new TextEncoder().encode(base))).toBe(true);
    expect(body.id).toBeTruthy();
  });

  it("are refused when the body was changed after signing", async () => {
    const res = await gemini.call("/ucp/checkout-sessions", { json: lines(["waratah", 1]), tamper: JSON.stringify(lines(["waratah", 99])) });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "digest_mismatch" });
  });

  it("are refused when signed with another key, or with a key the profile doesn't have", async () => {
    const wrongKey = await gemini.call("/ucp/checkout-sessions", { json: lines(["waratah", 1]), key: other.signingKey });
    expect(wrongKey.status).toBe(401);
    expect(await wrongKey.json()).toMatchObject({ code: "signature_invalid" });
    const unknown = await gemini.call("/ucp/checkout-sessions", { json: lines(["waratah", 1]), kid: "nobody" });
    expect(unknown.status).toBe(401);
    expect(await unknown.json()).toMatchObject({ code: "key_not_found" });
  });

  it("are refused when they leave out something UCP says they must cover", async () => {
    for (const cover of [
      ["@method", "@authority", "@path", "idempotency-key", "content-digest", "content-type"], // no ucp-agent
      ["@method", "@authority", "@path", "ucp-agent", "idempotency-key", "content-type"], // no body digest
      ["@method", "@path", "ucp-agent", "idempotency-key", "content-digest", "content-type"], // no authority
      ["@authority", "@path", "ucp-agent", "idempotency-key", "content-digest", "content-type"], // no method
    ]) {
      const res = await gemini.call("/ucp/checkout-sessions", { json: lines(["waratah", 1]), cover });
      expect(res.status, cover.join(" ")).toBe(401);
      expect(await res.json()).toMatchObject({ code: "signature_invalid" });
    }
  });

  it("are refused when Signature has nothing to go with, or isn't a signature", async () => {
    const noInput = await gemini.call("/ucp/checkout-sessions", { json: lines(["waratah", 1]), sign: false, headers: { signature: "sig1=:AAAA:" } });
    expect(noInput.status).toBe(401);
    expect(await noInput.json()).toMatchObject({ code: "signature_missing" });
    const junk = await gemini.call("/ucp/checkout-sessions", { json: lines(["waratah", 1]), sign: false, headers: { signature: "sig1=:AAAA:", "signature-input": 'sig1=("@method");keyid="platform-2026"' } });
    expect(junk.status).toBe(401);
  });
});

describe("repeating a request", () => {
  it("returns the first answer for the same Idempotency-Key and body, and does the work once", async () => {
    const idem = crypto.randomUUID();
    const json = lines(["waratah", 1]);
    const first = await create(gemini, json, { idem });
    const again = await create(gemini, json, { idem });
    expect(again.res.status).toBe(201);
    expect(again.body.id).toBe(first.body.id);
    const checkouts = await env.DB.prepare(`SELECT count(*) AS n FROM checkouts WHERE id = ?1`).bind(first.body.id).first<{ n: number }>();
    expect(checkouts!.n).toBe(1);
  });

  it("refuses the same key for a different body with 409", async () => {
    const idem = crypto.randomUUID();
    await create(gemini, lines(["waratah", 1]), { idem });
    const res = await gemini.call("/ucp/checkout-sessions", { json: lines(["waratah", 2]), idem });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "idempotency_conflict" });
  });

  it("keeps one platform's keys apart from another's", async () => {
    const idem = crypto.randomUUID();
    const a = await create(gemini, lines(["waratah", 1]), { idem });
    const b = await create(other, lines(["waratah", 1]), { idem });
    expect(b.res.status).toBe(201);
    expect(b.body.id).not.toBe(a.body.id);
  });
});

describe("changing and cancelling a checkout", () => {
  it("replaces the lines and the buyer, keeping the id of a line that stays", async () => {
    const { body } = await create(gemini, { ...lines(["waratah", 1], ["coast-banksia", 1]), buyer: { email: "a@example.com", first_name: "Ann" } });
    expect(body.buyer).toMatchObject({ email: "a@example.com", first_name: "Ann" });
    const waratahLine = body.line_items.find((l) => l.item.title === "Waratah")!;

    const res = await gemini.call(`/ucp/checkout-sessions/${body.id}`, { method: "PUT", json: { line_items: [{ id: waratahLine.id, item: { id: "waratah" }, quantity: 3 }] } });
    expect(res.status).toBe(200);
    const updated = (await res.json()) as Checkout;
    expect(updated.line_items).toHaveLength(1);
    expect(updated.line_items[0]).toMatchObject({ id: waratahLine.id, quantity: 3 });
    expect(updated.totals.at(-1)!.amount).toBe(10500);
    expect(updated.buyer).toBeUndefined(); // an update replaces the whole checkout: a buyer that isn't sent is cleared
    expect(updated.status).toBe("ready_for_complete");
  });

  it("matches a line by tree when it has no id, so the quantity is set rather than added", async () => {
    const { body } = await create(gemini, lines(["waratah", 2]));
    const res = await gemini.call(`/ucp/checkout-sessions/${body.id}`, { method: "PUT", json: lines(["waratah", 5]) });
    expect(((await res.json()) as Checkout).line_items.map((l) => l.quantity)).toEqual([5]);
  });

  it("cancels, and a cancelled checkout can't be changed or completed", async () => {
    const { body } = await create();
    const cancelled = (await (await gemini.call(`/ucp/checkout-sessions/${body.id}/cancel`, { method: "POST", json: {} })).json()) as Checkout;
    expect(cancelled.status).toBe("canceled");
    expect(cancelled.continue_url).toBeUndefined();

    const put = (await (await gemini.call(`/ucp/checkout-sessions/${body.id}`, { method: "PUT", json: lines(["waratah", 1]) })).json()) as Checkout;
    expect(put.status).toBe("canceled");
    expect(put.messages![0]).toMatchObject({ code: "invalid_state", severity: "unrecoverable" });
    const complete = (await (await gemini.call(`/ucp/checkout-sessions/${body.id}/complete`, { json: { payment: { instruments: [] } } })).json()) as Checkout;
    expect(complete.status).toBe("canceled");
    expect(h.stripe.payments.some((p) => p.checkoutId === body.id)).toBe(false);
  });

  it("treats an unfinished checkout past its time as over", async () => {
    const { body } = await create();
    await env.DB.prepare(`UPDATE checkouts SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?1`).bind(body.id).run();
    const got = (await (await gemini.call(`/ucp/checkout-sessions/${body.id}`)).json()) as Checkout;
    expect(got.status).toBe("canceled");
  });
});

describe("paying", () => {
  const pay = (id: string, p: Platform = gemini, instruments: unknown[] = [{ id: "pi_1", handler_id: "stripe_test", type: "card", credential: { type: "stripe_payment_method", token: "pm_card_visa" } }], o = {}) =>
    p.call(`/ucp/checkout-sessions/${id}/complete`, { json: { payment: { instruments } }, ...o });

  it("charges a test card on a signed request, makes the order, and sends the invoice", async () => {
    const { body } = await create(gemini, { ...lines(["smooth-barked-apple", 2], ["coast-banksia", 1]), buyer: { email: "ucp-buyer@example.com", first_name: "Una" } });
    const res = await pay(body.id);
    expect(res.status).toBe(200);
    const done = (await res.json()) as Checkout;
    expect(done.status).toBe("completed");
    expect(done.order!.id).toMatch(/^PMT-\d{4}-\d{6}$/);
    expect(done.order!.permalink_url).toContain(`/orders/${done.order!.id}?t=`);
    expect(done.continue_url).toBeUndefined();
    // Stripe was asked for the server's total and the platform's PaymentMethod, once
    expect(h.stripe.payments.filter((p) => p.checkoutId === body.id)).toEqual([{ checkoutId: body.id, amountCents: 8000, paymentMethod: "pm_card_visa" }]);
    // the answer never repeats the credential
    expect(JSON.stringify(done)).not.toContain("pm_card_visa");

    const order = await env.DB.prepare(`SELECT channel, agent_id, status, guest_email, total_cents FROM orders WHERE id = ?1`).bind(done.order!.id).first();
    expect(order).toMatchObject({ channel: "ucp", agent_id: gemini.url, status: "paid", guest_email: "ucp-buyer@example.com", total_cents: 8000 });
    expect(h.mailer.sent.filter((m) => m.to === "ucp-buyer@example.com").length).toBeGreaterThanOrEqual(2);
    expect((await history()).some((r) => r.action === "payment.completed" && r.channel === "ucp" && r.verified === 1)).toBe(true);

    // a second complete shows the finished checkout and does not charge again
    const again = (await (await pay(body.id)).json()) as Checkout;
    expect(again.status).toBe("completed");
    expect(again.order!.id).toBe(done.order!.id);
    expect(h.stripe.payments.filter((p) => p.checkoutId === body.id)).toHaveLength(1);
  });

  it("tells the platform about its order with a webhook we signed", async () => {
    const { body } = await create(gemini, { ...lines(["waratah", 1]), buyer: { email: "hook@example.com" } });
    const done = (await (await pay(body.id)).json()) as Checkout;
    expect(gemini.webhooks).toHaveLength(1);
    const hook = gemini.webhooks[0]!;
    expect(hook.headers.get("ucp-agent")).toBe(`profile="${ORIGIN}/.well-known/ucp"`);
    expect(hook.headers.get("webhook-id")).toBeTruthy();
    expect(Number(hook.headers.get("webhook-timestamp"))).toBeGreaterThan(1_700_000_000);
    expect(hook.headers.get("content-digest")).toBe(await digestOf(hook.body));
    const order = JSON.parse(hook.body) as { id: string; checkout_id: string; label: string; ucp: { capabilities: Record<string, unknown> }; totals: Array<{ type: string; amount: number }> };
    expect(order).toMatchObject({ id: done.order!.id, checkout_id: body.id, label: "Paid" });
    expect(order.ucp.capabilities).toHaveProperty("dev.ucp.shopping.order");
    expect(order.totals.at(-1)).toEqual({ type: "total", amount: 3500 });

    // signed over what UCP requires, verifiable with the key in our profile
    const input = hook.headers.get("signature-input")!;
    expect(input).toContain('("@method" "@authority" "@path" "ucp-agent" "content-digest" "content-type")');
    const profile = (await (await h.call("/.well-known/ucp")).json()) as { keys: Array<{ x: string; y: string; kid: string }> };
    expect(input).toContain(`keyid="${profile.keys[0]!.kid}"`);
    const base = [
      `"@method": POST`,
      `"@authority": gemini.test`,
      `"@path": /webhooks/orders`,
      `"ucp-agent": ${hook.headers.get("ucp-agent")}`,
      `"content-digest": ${hook.headers.get("content-digest")}`,
      `"content-type": application/json`,
      `"@signature-params": ${input.slice(5)}`,
    ].join("\n");
    const sig = Uint8Array.from(atob(/:(.*):/.exec(hook.headers.get("signature")!)![1]!), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: profile.keys[0]!.x, y: profile.keys[0]!.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sig, new TextEncoder().encode(base))).toBe(true);
  });

  it("keeps trying the webhook until the platform takes it, with the same Webhook-Id", async () => {
    gemini.webhookStatus = 500;
    const { body } = await create(gemini, { ...lines(["waratah", 1]), buyer: { email: "retry@example.com" } });
    await pay(body.id);
    expect(gemini.webhooks).toHaveLength(1);
    const pending = await env.DB.prepare(`SELECT id, status, attempts FROM outbox WHERE kind = 'ucp_webhook' AND to_email = ?1 AND status = 'pending'`).bind(gemini.url).first<{ id: string; attempts: number }>();
    expect(pending).toBeTruthy();
    expect(pending!.attempts).toBe(1);

    gemini.webhookStatus = 200;
    await env.DB.prepare(`UPDATE outbox SET next_attempt_at = '2020-01-01T00:00:00.000Z' WHERE id = ?1`).bind(pending!.id).run();
    await runCron(env, h.deps);
    expect(gemini.webhooks).toHaveLength(2);
    expect(gemini.webhooks[1]!.headers.get("webhook-id")).toBe(gemini.webhooks[0]!.headers.get("webhook-id"));
    expect((await env.DB.prepare(`SELECT status FROM outbox WHERE id = ?1`).bind(pending!.id).first<{ status: string }>())!.status).toBe("sent");
  });

  it("hands the buyer to our payment page when no payment was sent", async () => {
    const { body } = await create();
    const res = (await (await gemini.call(`/ucp/checkout-sessions/${body.id}/complete`, { json: {} })).json()) as Checkout;
    expect(res.status).toBe("requires_escalation");
    expect(res.continue_url).toBeTruthy();
    expect(res.messages!.find((m) => m.severity === "requires_buyer_input")).toMatchObject({ type: "error", code: "payment_required" });
    expect((await history()).some((r) => r.action === "checkout.escalated")).toBe(true);
    expect(h.stripe.payments.some((p) => p.checkoutId === body.id)).toBe(false);

    // the buyer pays on Stripe's page; the platform then sees the order
    const e = await (await import("./helpers.js")).paidEvent(body.id, { email: "page@example.com" });
    await h.call("/api/stripe/webhook", { method: "POST", body: e.body, headers: { "stripe-signature": e.signature } });
    const after = (await (await gemini.call(`/ucp/checkout-sessions/${body.id}`)).json()) as Checkout;
    expect(after.status).toBe("completed");
    expect(after.order!.id).toMatch(/^PMT-/);
    expect(gemini.webhooks.length).toBeGreaterThanOrEqual(1); // the platform hears about it either way
  });

  it("won't charge a card on a request that isn't signed", async () => {
    const { body } = await create(gemini, lines(["waratah", 1]), { sign: false });
    const res = (await (await pay(body.id, gemini, undefined, { sign: false })).json()) as Checkout;
    expect(res.status).toBe("requires_escalation");
    expect(res.messages!.map((m) => m.code)).toContain("signature_required");
    expect(h.stripe.payments.some((p) => p.checkoutId === body.id)).toBe(false);
  });

  it("keeps the checkout open and says why when the card is refused", async () => {
    const { body } = await create();
    h.stripe.nextPayment = "decline";
    const res = (await (await pay(body.id)).json()) as Checkout;
    expect(res.status).toBe("ready_for_complete");
    expect(res.messages!.find((m) => m.code === "payment_failed")).toMatchObject({ severity: "recoverable", content: "Your card was declined.", path: "$.payment.instruments[0]" });
    // and they can try again
    const retry = (await (await pay(body.id)).json()) as Checkout;
    expect(retry.status).toBe("completed");
  });

  it("sends the buyer to our page when the card needs them to confirm it", async () => {
    const { body } = await create();
    h.stripe.nextPayment = "requires_action";
    const res = (await (await pay(body.id)).json()) as Checkout;
    expect(res.status).toBe("requires_escalation");
    expect(res.continue_url).toBeTruthy();
  });

  it("refuses payments that aren't what we declared", async () => {
    const { body } = await create();
    const card = { id: "pi_1", handler_id: "stripe_test", type: "card", credential: { type: "stripe_payment_method", token: "pm_card_visa" } };
    const cases: Array<[unknown[], string]> = [
      [[{ ...card, handler_id: "other_handler" }], "$.payment.instruments[0].handler_id"],
      [[{ ...card, credential: { type: "x", token: "tok_visa" } }], "$.payment.instruments[0].credential.token"],
      [[{ ...card, credential: { type: "x", token: "pm_x'; DROP TABLE orders;--" } }], "$.payment.instruments[0].credential.token"],
      [[card, { ...card, id: "pi_2" }], "$.payment.instruments"],
    ];
    for (const [instruments, path] of cases) {
      const res = (await (await pay(body.id, gemini, instruments)).json()) as Checkout;
      expect(res.status, path).toBe("ready_for_complete");
      expect(res.messages!.find((m) => m.code === "payment_failed"), path).toMatchObject({ severity: "recoverable", path });
    }
    expect(h.stripe.payments.some((p) => p.checkoutId === body.id)).toBe(false);
  });

  it("won't complete another platform's checkout", async () => {
    const { body } = await create();
    const res = (await (await pay(body.id, other)).json()) as Checkout;
    expect(res.ucp.status).toBe("error");
    expect(h.stripe.payments.some((p) => p.checkoutId === body.id)).toBe(false);
  });
});

describe("reading an order", () => {
  async function paidOrder(p: Platform = gemini, token?: string) {
    const { body } = await create(p, { ...lines(["waratah", 1]), buyer: { email: "order@example.com" } }, token ? { token } : {});
    const done = (await (await p.call(`/ucp/checkout-sessions/${body.id}/complete`, { json: { payment: { instruments: [{ id: "i", handler_id: "stripe_test", credential: { token: "pm_card_visa" } }] } }, ...(token ? { token } : {}) })).json()) as Checkout;
    return done.order!.id;
  }
  const orderBody = async (res: Response) => (await res.json()) as { id?: string; label?: string; checkout_id?: string; line_items?: Array<{ quantity: { total: number } }>; ucp: { status?: string }; messages?: Array<{ code: string }> };

  it("lets the platform that made the order read it with its signature", async () => {
    const id = await paidOrder();
    const res = await gemini.call(`/ucp/orders/${id}`);
    expect(res.status).toBe(200);
    expect(await orderBody(res)).toMatchObject({ id, label: "Paid", line_items: [{ quantity: { total: 1 } }] });
  });

  it("asks for an identity when there is none, naming where to sign in", async () => {
    const id = await paidOrder();
    const res = await gemini.call(`/ucp/orders/${id}`, { sign: false });
    expect(res.status).toBe(401);
    const challenge = res.headers.get("www-authenticate")!;
    expect(challenge).toContain('Bearer realm="https://auth.plantmeatree.test/"');
    expect(challenge).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource"`);
    expect(challenge).not.toContain("error=");
    expect(await res.json()).toMatchObject({ code: "identity_required" });
    // and it asks the same whether or not the order exists, so order numbers can't be probed
    expect((await gemini.call("/ucp/orders/PMT-2099-999999", { sign: false })).status).toBe(401);
  });

  it("says not found to a platform that didn't make the order, and to one that asks for an order that isn't there", async () => {
    const id = await paidOrder();
    for (const [p, order] of [[other, id], [gemini, "PMT-2099-999999"]] as const) {
      const res = await p.call(`/ucp/orders/${order}`);
      expect(res.status).toBe(200);
      const b = await orderBody(res);
      expect(b.ucp.status).toBe("error");
      expect(b.messages![0]!.code).toBe("not_found");
    }
  });

  it("gives a stale token a 401 invalid_token, so the platform refreshes it", async () => {
    const id = await paidOrder();
    const expired = await makeToken({ sub: "auth0|late", scope: "dev.ucp.shopping.order:read", expiresIn: "-1h" });
    const res = await gemini.call(`/ucp/orders/${id}`, { sign: false, token: expired });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  it("asks for the order scope, in full, when the token lacks it", async () => {
    const id = await paidOrder();
    const token = await makeToken({ sub: "auth0|noscope", scope: "dev.ucp.shopping.checkout:manage", clientId: "https://gemini.test/client" });
    const res = await gemini.call(`/ucp/orders/${id}`, { sign: false, token });
    expect(res.status).toBe(403);
    expect(res.headers.get("www-authenticate")).toContain('error="insufficient_scope"');
    expect(res.headers.get("www-authenticate")).toContain('scope="dev.ucp.shopping.order:read"');
  });

  it("links an account, so the order is theirs: on their account, readable with their token, and in their history", async () => {
    const sub = "auth0|ucp-linked";
    const token = await makeToken({
      sub,
      scope: "dev.ucp.shopping.checkout:manage dev.ucp.shopping.order:read",
      clientId: "https://gemini.test/client",
      email: "linked@example.com",
      emailVerified: true,
    });
    const first = await create(gemini, lines(["waratah", 1]), { token });
    expect(first.body.messages!.map((m) => m.code)).not.toContain("identity_optional");
    const done = (await (await gemini.call(`/ucp/checkout-sessions/${first.body.id}/complete`, { token, json: { payment: { instruments: [{ id: "i", handler_id: "stripe_test", credential: { token: "pm_card_visa" } }] } } })).json()) as Checkout;
    const orderId = done.order!.id;
    expect((await env.DB.prepare(`SELECT user_sub FROM orders WHERE id = ?1`).bind(orderId).first<{ user_sub: string }>())!.user_sub).toBe(sub);
    // the buyer's invoice goes to the address on their account
    expect(h.mailer.sent.some((m) => m.to === "linked@example.com")).toBe(true);

    // the buyer sees it on the website like any order
    const web = await h.call("/api/orders", { token: await userToken(sub) });
    expect(((await web.json()) as { orders: Array<{ id: string }> }).orders.map((o) => o.id)).toContain(orderId);
    // and the platform can read it with the buyer's token alone, without signing
    const read = await gemini.call(`/ucp/orders/${orderId}`, { sign: false, token });
    expect(read.status).toBe(200);
    // the history shows UCP, as the buyer: before linking and after
    const mine = (await history()).filter((r) => r.channel === "ucp" && r.signed_in === 1);
    expect(mine.map((r) => r.action)).toEqual(expect.arrayContaining(["checkout.start", "payment.completed"]));
    expect(mine.every((r) => r.subject_type === "user" || r.action === "payment.completed")).toBe(true);
    const viaApi = (await (await h.call("/api/me/history?channel=ucp&limit=50", { token: await userToken(sub) })).json()) as { items: Array<{ action: string; agent_name: string }> };
    expect(viaApi.items.map((i) => i.action)).toEqual(expect.arrayContaining(["cart.add", "checkout.start", "payment.completed"]));
    expect(viaApi.items.every((i) => i.agent_name === "Gemini")).toBe(true);
  });

  it("won't show one buyer's order to another buyer, even with the right scope", async () => {
    const owner = await makeToken({ sub: "auth0|owner-a", scope: "dev.ucp.shopping.checkout:manage dev.ucp.shopping.order:read", clientId: "https://gemini.test/client", email: "a@example.com", emailVerified: true });
    const stranger = await makeToken({ sub: "auth0|stranger-b", scope: "dev.ucp.shopping.order:read", clientId: "https://gemini.test/client" });
    const id = await paidOrder(gemini, owner);
    const res = await gemini.call(`/ucp/orders/${id}`, { sign: false, token: stranger });
    expect(res.status).toBe(200);
    expect((await orderBody(res)).messages![0]!.code).toBe("not_found");
  });

  it("refuses a token that was issued to a different platform than the one calling", async () => {
    const stolen = await makeToken({ sub: "auth0|victim", scope: "dev.ucp.shopping.checkout:manage dev.ucp.shopping.order:read", clientId: "https://gemini.test/client" });
    const res = await other.call("/ucp/checkout-sessions", { json: lines(["waratah", 1]), token: stolen });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "identity_conflict" });
  });

  it("ignores a token that didn't agree to checkout, and treats the buyer as a guest", async () => {
    const token = await makeToken({ sub: "auth0|readonly", scope: "dev.ucp.shopping.order:read", clientId: "https://gemini.test/client" });
    const { body } = await create(gemini, lines(["waratah", 1]), { token });
    expect(body.messages!.map((m) => m.code)).toContain("identity_optional");
    const row = await env.DB.prepare(`SELECT count(*) AS n FROM identities WHERE user_sub = ?1`).bind("auth0|readonly").first<{ n: number }>();
    expect(row!.n).toBe(0);
  });
});

describe("echo (troubleshooting capability)", () => {
  it("is in the profile under our own name, with its description and schema served from www", async () => {
    const profile = (await (await h.call("/.well-known/ucp")).json()) as { ucp: { capabilities: Record<string, Array<{ spec: string; schema: string }>> } };
    const [entry] = profile.ucp.capabilities["net.plantmeatree.www.diagnostics.echo"]!;
    expect(new URL(entry!.schema).host).toBe("www.plantmeatree.test");
    const spec = await h.call(new URL(entry!.spec).pathname);
    expect(spec.headers.get("content-type")).toContain("text/markdown");
    expect(await spec.text()).toContain("GET https://www.plantmeatree.test/ucp/echo");
    const schema = (await (await h.call(new URL(entry!.schema).pathname)).json()) as { title: string };
    expect(schema.title).toBe("net.plantmeatree.www.diagnostics.echo");
  });

  it("says the signature verified, and what was negotiated, though the platform didn't declare echo", async () => {
    const res = await gemini.call("/ucp/echo");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.ucp).toMatchObject({ profile_url: gemini.url, signature_present: true, signature_verified: true, negotiated: { version: "2026-08-25" } });
    expect(body.ucp.negotiated.capabilities).toEqual(expect.arrayContaining(["dev.ucp.shopping.checkout"]));
    expect(body.ucp.negotiated.capabilities).not.toContain("net.plantmeatree.www.diagnostics.echo");
    expect(body.classification).toMatchObject({ channel: "ucp", verified: true });
    // signed back, like every UCP answer
    expect(res.headers.get("signature")).toBeTruthy();
  });

  it("says so when a request isn't signed, and shows a linked buyer's token without needing any scope", async () => {
    const token = await makeToken({ sub: "auth0|echo-ucp", scope: "", clientId: "https://gemini.test/client" });
    const body = (await (await gemini.call("/ucp/echo", { sign: false, token })).json()) as Record<string, any>;
    expect(body.ucp).toMatchObject({ signature_present: false, signature_verified: false });
    expect(body.access_token.verification).toMatchObject({ valid: true, kind: "user" });
    expect(body.classification).toMatchObject({ channel: "ucp", verified: false, signed_in: true });
  });
});
