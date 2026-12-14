import { describe, expect, it } from "vitest";
import { env, guestToken, harness, makeToken, paidEvent, userToken } from "./helpers.js";

const h = harness();

const add = (token: string, body: Record<string, unknown>, headers?: Record<string, string>) =>
  h.call("/api/cart/items", { method: "POST", token, json: body, headers });
const history = async (token: string, query = "") =>
  (await (await h.call(`/api/me/history${query}`, { token })).json()) as {
    items: Array<{ action: string; channel: string; agent_id: string | null; agent_name: string | null; verified: boolean; signed_in: boolean; summary: string }>;
    next_cursor: string | null;
  };

describe("the interaction log", () => {
  it("records what a guest does, tagged as a person on the web", async () => {
    const g = await guestToken();
    await h.call("/api/products/waratah", { token: g.token });
    await add(g.token, { product: "waratah", quantity: 2, gift_note: "hi" });
    const rows = await env.DB.prepare(`SELECT subject_type, subject_id, channel, verified, signed_in, action, summary, ip_hash FROM interactions WHERE subject_id = ?1 ORDER BY rowid`)
      .bind(g.id)
      .all<Record<string, unknown>>();
    expect(rows.results.map((r) => r.action)).toEqual(["product.view", "cart.add"]);
    expect(rows.results[1]).toMatchObject({ subject_type: "anon", channel: "web", verified: 1, signed_in: 0, summary: "Added 2 × Waratah with a gift note" });
  });

  it("records nothing for a visitor with no session at all", async () => {
    const before = await env.DB.prepare(`SELECT count(*) AS n FROM interactions`).first<{ n: number }>();
    await h.call("/api/products/waratah");
    const after = await env.DB.prepare(`SELECT count(*) AS n FROM interactions`).first<{ n: number }>();
    expect(after!.n).toBe(before!.n);
  });

  it("stores only a salted hash of the IP address", async () => {
    const g = await guestToken();
    await add(g.token, { product: "waratah", quantity: 1 }, { "cf-connecting-ip": "203.0.113.7" });
    const row = await env.DB.prepare(`SELECT ip_hash FROM interactions WHERE subject_id = ?1`).bind(g.id).first<{ ip_hash: string }>();
    expect(row!.ip_hash).toMatch(/^[0-9a-f]{32}$/);
    expect(row!.ip_hash).not.toContain("203");
  });

  describe("telling the channels apart from the traffic", () => {
    async function channelOf(headers: Record<string, string>, tokenOpts?: { act?: Record<string, unknown> }) {
      const id = `anon@ch-${crypto.randomUUID().slice(0, 8)}`;
      const token = await makeToken({ sub: id, anonymous: true, scope: "cart:write", act: tokenOpts?.act });
      await add(token, { product: "waratah", quantity: 1 }, headers);
      return env.DB.prepare(`SELECT channel, agent_id, agent_name, verified FROM interactions WHERE subject_id = ?1`).bind(id).first<Record<string, unknown>>();
    }

    it("a Poppy Session header that doesn't verify is refused (HTTP 400), and nothing is recorded under it", async () => {
      const id = `anon@forged-${crypto.randomUUID().slice(0, 8)}`;
      const token = await makeToken({ sub: id, anonymous: true, scope: "cart:write" });
      const res = await add(token, { product: "waratah", quantity: 1 }, { "poppy-session": "forged", "poppy-version": "1.0" });
      expect(res.status).toBe(400);
      expect(await env.DB.prepare(`SELECT count(*) AS n FROM interactions WHERE subject_id = ?1`).bind(id).first<{ n: number }>()).toEqual({ n: 0 });
    });
    it("a UCP-Agent header without a valid signature is unverified too", async () => {
      expect(await channelOf({ "ucp-agent": 'profile="https://gemini.example/.well-known/ucp"' })).toMatchObject({ channel: "ucp", verified: 0 });
    });
    it("a Signature-Agent header marks a signing browser agent, unverified until its key is checked", async () => {
      expect(await channelOf({ "signature-agent": "https://agent.example/.well-known/http-message-signatures-directory" })).toMatchObject({
        channel: "web_agent",
        verified: 0,
      });
    });
    it("an actor in the token marks an agent driving the browser", async () => {
      expect(await channelOf({}, { act: { sub: "https://muse.example/agent.json", poppy_agent_id: "shopping" } })).toMatchObject({
        channel: "poppy_browser",
        agent_id: "https://muse.example/agent.json",
        verified: 1,
      });
    });
    it("no agent signals at all is a person on the web", async () => {
      expect(await channelOf({})).toMatchObject({ channel: "web", agent_id: null, verified: 1 });
    });
  });
});

describe("signing in after browsing as a guest", () => {
  it("brings the guest's cart and history into the account, once", async () => {
    const g = await guestToken();
    await h.call("/api/products/coast-banksia", { token: g.token });
    await add(g.token, { product: "waratah", quantity: 2 });

    // the login carries the anonymous session over, through the link-anonymous Action's claim
    const user = await userToken("auth0|gina", { anonSub: g.id });
    const cart = (await (await h.call("/api/cart", { token: user })).json()) as { cart: { items: Array<{ slug: string; quantity: number }> } };
    expect(cart.cart.items).toEqual([expect.objectContaining({ slug: "waratah", quantity: 2 })]);

    const page = await history(user);
    expect(page.items.map((i) => i.action).sort()).toEqual(["account.linked", "cart.add", "product.view"]);
    expect(page.items.find((i) => i.action === "cart.add")).toMatchObject({ channel: "web", signed_in: false });

    // doing it again changes nothing: no second merge, no second "linked" row
    await h.call("/api/cart", { token: user });
    expect((await history(user)).items.filter((i) => i.action === "account.linked")).toHaveLength(1);
    const again = (await (await h.call("/api/cart", { token: user })).json()) as { cart: { items: Array<{ quantity: number }> } };
    expect(again.cart.items[0]!.quantity).toBe(2);

    // and the old guest cart is gone
    const guestCart = (await (await h.call("/api/cart", { token: g.token })).json()) as { cart: { items: unknown[] } };
    expect(guestCart.cart.items).toEqual([]);
  });

  it("never lets a second account take over a guest session that was already claimed", async () => {
    const g = await guestToken();
    await add(g.token, { product: "waratah", quantity: 1 });
    const owner = await userToken("auth0|owner", { anonSub: g.id });
    await h.call("/api/cart", { token: owner });

    // The guest session lives on and adds something new after being claimed.
    await add(g.token, { product: "coast-banksia", quantity: 3 });

    const thief = await userToken("auth0|thief", { anonSub: g.id });
    const cart = (await (await h.call("/api/cart", { token: thief })).json()) as { cart: { items: unknown[] } };
    expect(cart.cart.items).toEqual([]);
    // ...and it is still the guest's own cart, untouched.
    const still = (await (await h.call("/api/cart", { token: g.token })).json()) as { cart: { items: unknown[] } };
    expect(still.cart.items).toHaveLength(1);
    expect((await history(thief)).items).toEqual([]);
    expect((await history(owner)).items.length).toBeGreaterThan(0);
  });

  it("takes over a guest token sent beside the account's own in Guest-Token (an MCP chat that signed in), once", async () => {
    const g = await guestToken();
    await add(g.token, { product: "waratah", quantity: 2 });
    const user = await userToken("auth0|guest-header");
    const withGuest = { "guest-token": g.token };

    const cart = (await (await h.call("/api/cart", { token: user, headers: withGuest })).json()) as { cart: { items: Array<{ slug: string; quantity: number }> } };
    expect(cart.cart.items).toEqual([expect.objectContaining({ slug: "waratah", quantity: 2 })]);
    await h.call("/api/cart", { token: user, headers: withGuest });
    const page = await history(user);
    expect(page.items.filter((i) => i.action === "account.linked")).toHaveLength(1);
    expect(page.items.some((i) => i.action === "cart.add" && i.signed_in === false)).toBe(true);

    // another account sending the same guest token gets nothing
    const other = await userToken("auth0|guest-header-2");
    const theirs = (await (await h.call("/api/cart", { token: other, headers: withGuest })).json()) as { cart: { items: unknown[] } };
    expect(theirs.cart.items).toEqual([]);
  });

  it("ignores a Guest-Token that isn't a good guest token for this API, without failing the request", async () => {
    const victim = await userToken("auth0|guest-header-victim");
    await add(victim, { product: "waratah", quantity: 1 });
    const user = await userToken("auth0|guest-header-3");
    for (const bad of [victim, "garbage", await makeToken({ sub: "anon@x", anonymous: true, scope: "cart:write", audience: "https://elsewhere.example/api" })]) {
      const res = await h.call("/api/cart", { token: user, headers: { "guest-token": bad } });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { cart: { items: unknown[] } }).cart.items).toEqual([]);
    }
  });

  it("keeps history after a guest pays, then signs in", async () => {
    const g = await guestToken();
    await add(g.token, { product: "port-jackson-fig", quantity: 1 });
    const { checkout } = (await (await h.call("/api/checkout", { method: "POST", token: g.token })).json()) as { checkout: { id: string } };
    const ev = await paidEvent(checkout.id, { email: "gina2@example.com" });
    await h.call("/api/stripe/webhook", { method: "POST", body: ev.body, headers: { "stripe-signature": ev.signature } });

    const user = await userToken("auth0|gina2", { anonSub: g.id, email: "gina2@example.com" });
    const page = await history(user);
    const actions = page.items.map((i) => i.action);
    expect(actions).toEqual(expect.arrayContaining(["cart.add", "checkout.start", "payment.completed", "account.linked"]));
    expect(page.items.find((i) => i.action === "payment.completed")).toMatchObject({ channel: "web", verified: true, summary: expect.stringMatching(/^Paid \$45\.00 for order PMT-/) });
  });

  it("claims guest orders placed with the same verified email, and not with an unverified one", async () => {
    const g = await guestToken();
    await add(g.token, { product: "waratah", quantity: 1 });
    const { checkout } = (await (await h.call("/api/checkout", { method: "POST", token: g.token })).json()) as { checkout: { id: string } };
    const ev = await paidEvent(checkout.id, { email: "Harriet@Example.com" });
    await h.call("/api/stripe/webhook", { method: "POST", body: ev.body, headers: { "stripe-signature": ev.signature } });

    const impostor = await userToken("auth0|impostor", { email: "harriet@example.com", emailVerified: false });
    expect(((await (await h.call("/api/orders", { token: impostor })).json()) as { orders: unknown[] }).orders).toEqual([]);

    const harriet = await userToken("auth0|harriet", { email: "harriet@example.com", emailVerified: true });
    expect(((await (await h.call("/api/orders", { token: harriet })).json()) as { orders: unknown[] }).orders).toHaveLength(1);
  });
});

describe("GET /api/me/history", () => {
  it("is private to the account, and needs history:read", async () => {
    const guest = await guestToken();
    expect((await h.call("/api/me/history", { token: guest.token })).status).toBe(401);
    expect((await h.call("/api/me/history")).status).toBe(401);
    const noScope = await userToken("auth0|ivy", { scope: "cart:write" });
    expect((await h.call("/api/me/history", { token: noScope })).status).toBe(403);

    const a = await userToken("auth0|alpha");
    const b = await userToken("auth0|beta");
    await add(a, { product: "waratah", quantity: 1 });
    expect((await history(a)).items.length).toBeGreaterThan(0);
    expect((await history(b)).items).toEqual([]);
  });

  it("filters by channel and action, and rejects unknown values", async () => {
    const u = await userToken("auth0|jo");
    await h.call("/api/products/waratah", { token: u });
    await add(u, { product: "waratah", quantity: 1 });
    await add(u, { product: "coast-banksia", quantity: 1 }, { "ucp-agent": 'profile="https://gemini.example/.well-known/ucp"' });

    expect((await history(u, "?channel=ucp")).items.map((i) => i.action)).toEqual(["cart.add"]);
    expect((await history(u, "?action=product.view")).items.map((i) => i.action)).toEqual(["product.view"]);
    expect((await h.call("/api/me/history?channel=carrier-pigeon", { token: u })).status).toBe(400);
    expect((await h.call("/api/me/history?action=nope", { token: u })).status).toBe(400);
    expect((await h.call("/api/me/history?limit=0", { token: u })).status).toBe(400);
  });

  it("pages newest first without repeating or skipping rows", async () => {
    const u = await userToken("auth0|kim");
    for (let i = 0; i < 7; i++) await add(u, { product: "waratah", quantity: 1 });
    const all = (await history(u, "?limit=100")).items;
    expect(all).toHaveLength(7);

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await history(u, `?limit=3${cursor ? `&cursor=${cursor}` : ""}`);
      expect(page.items.length).toBeLessThanOrEqual(3);
      seen.push(...page.items.map((i) => (i as unknown as { id: string }).id));
      cursor = page.next_cursor;
      pages++;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(7);
    expect(seen).toEqual(all.map((i) => (i as unknown as { id: string }).id));
  });

  it("returns the profile at /api/me, and for a guest or no one, who they are instead", async () => {
    const u = await userToken("auth0|lee", { email: "lee@example.com", name: "Lee Tree" });
    const res = await h.call("/api/me", { token: u });
    expect(await res.json()).toMatchObject({ signed_in: true, user: { sub: "auth0|lee", email: "lee@example.com", email_verified: true, name: "Lee Tree" }, guest: null, channel: "web" });

    const guest = await guestToken();
    const asGuest = await h.call("/api/me", { token: guest.token });
    expect(asGuest.status).toBe(200);
    expect(await asGuest.json()).toEqual({ signed_in: false, user: null, guest: { kind: "anonymous_session" }, scopes: ["cart:write"], agent: null, channel: "web", server_time: expect.any(String) });

    const nobody = await h.call("/api/me");
    expect(nobody.status).toBe(200);
    expect(await nobody.json()).toEqual({ signed_in: false, user: null, guest: null, scopes: [], agent: null, channel: "web", server_time: expect.any(String) });
  });

  it("keeps the history for signed-in accounts", async () => {
    const guest = await guestToken();
    expect((await h.call("/api/me/history", { token: guest.token })).status).toBe(401);
  });
});
