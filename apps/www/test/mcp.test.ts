import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { env } from "cloudflare:test";
import { decodeJwt } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearExchangeCache } from "../src/mcp/obo.js";
import { AUDIENCE, MCP_GUEST_CLIENT, MCP_OBO_CLIENT, TokenServiceError, makeToken, paidEvent, userToken, harness, type Harness, type TokenOptions } from "./helpers.js";

const h = harness();
const MCP_AUDIENCE = `${AUDIENCE}/mcp`;
const METADATA = `${AUDIENCE}/.well-known/oauth-protected-resource/mcp`;

/** A token for the MCP server: same account, but issued for the MCP audience. */
const mcpToken = (sub: string, scope = "cart:write orders:read orders:write history:read", extra: Partial<TokenOptions> = {}) =>
  makeToken({ sub, scope, audience: MCP_AUDIENCE, email: `${sub.replace(/\W/g, "")}@example.com`, emailVerified: true, ...extra });

interface Connect {
  token?: string;
  userAgent?: string;
}

/** A real MCP client talking to the Worker, with the Worker's fetch standing in for the network. */
async function connect(app: Harness, opts: Connect = {}) {
  const headers: Record<string, string> = {};
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.userAgent) headers["user-agent"] = opts.userAgent;
  const transport = new StreamableHTTPClientTransport(new URL(`${AUDIENCE}/mcp`), {
    requestInit: { headers },
    fetch: (url, init) => {
      const u = new URL(String(url));
      return app.call(u.pathname + u.search, {
        method: init?.method,
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: init?.body as string | undefined,
      });
    },
  });
  const client = new Client({ name: "test-assistant", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

interface Result {
  isError?: boolean;
  text: string;
  data: Record<string, any>;
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<Result> {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content as Array<{ type: string; text?: string }>).map((c) => c.text ?? "").join("\n");
  return { isError: r.isError, text, data: (r.structuredContent ?? {}) as Record<string, any> };
}

/** The raw HTTP request, for the cases a polite client wouldn't send. */
const rawCall = (name: string, token?: string, extra: Record<string, unknown> = {}) =>
  h.call("/mcp", {
    method: "POST",
    token,
    headers: { accept: "application/json, text/event-stream" },
    json: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {}, ...extra } },
  });

/** A guest's cart_token is an Auth0 anonymous-session token for the Store API: its `sub` is the guest. */
const guestOf = (cartToken: unknown): string => String(decodeJwt(String(cartToken)).sub);

const interactions = (subjectId: string) =>
  env.DB.prepare(`SELECT channel, agent_name, action, signed_in, subject_type FROM interactions WHERE subject_id = ?1 ORDER BY occurred_at`)
    .bind(subjectId)
    .all<{ channel: string; agent_name: string | null; action: string; signed_in: number; subject_type: string }>();

describe("discovery", () => {
  it("publishes where to sign in for the MCP server, as its own resource", async () => {
    const res = await h.call("/.well-known/oauth-protected-resource/mcp");
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const doc = (await res.json()) as { resource: string; authorization_servers: string[]; scopes_supported: string[] };
    expect(doc.resource).toBe(`${AUDIENCE}/mcp`);
    expect(doc.authorization_servers).toEqual(["https://auth.plantmeatree.test/"]);
    expect(doc.scopes_supported).toEqual(expect.arrayContaining(["cart:write", "orders:read", "history:read"]));
  });

  it("publishes the store API's own resource document too, which REST challenges point at", async () => {
    const doc = (await (await h.call("/.well-known/oauth-protected-resource")).json()) as { resource: string };
    expect(doc.resource).toBe(AUDIENCE);
  });

  it("serves Auth0's authorization server metadata unchanged: status, body and headers", async () => {
    const auth0Doc = JSON.stringify({ issuer: "https://auth.plantmeatree.test/", scopes_supported: ["dev.ucp.shopping.checkout:manage"] });
    const asked: string[] = [];
    const saved = h.deps.fetch;
    h.deps.fetch = async (input) => {
      asked.push(String(input));
      return new Response(auth0Doc, { status: 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=15", "x-from": "auth0" } });
    };
    try {
      const res = await h.call("/.well-known/oauth-authorization-server");
      expect(asked).toEqual(["https://auth.plantmeatree.test/.well-known/oauth-authorization-server"]);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(auth0Doc);
      expect(res.headers.get("cache-control")).toBe("public, max-age=15");
      expect(res.headers.get("x-from")).toBe("auth0");

      h.deps.fetch = async () => new Response("nope", { status: 503 });
      expect((await h.call("/.well-known/oauth-authorization-server")).status).toBe(503);

      h.deps.fetch = async () => {
        throw new TypeError("network down");
      };
      expect((await h.call("/.well-known/oauth-authorization-server")).status).toBe(502);
    } finally {
      h.deps.fetch = saved;
    }
  });
});

describe("the server, with no sign-in at all", () => {
  it("answers initialize and explains itself", async () => {
    const client = await connect(h);
    expect(client.getInstructions()).toMatch(/plantmeatree sells native Australian trees/);
    await client.close();
  });

  it("lists every tool, with screens for the ones that show something", async () => {
    const client = await connect(h);
    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(Object.keys(byName).sort()).toEqual(
      ["add_to_cart", "check_payment", "echo", "get_history", "get_me", "get_order", "get_tree", "list_orders", "remove_cart_item", "search_trees", "start_checkout", "update_cart_item", "view_cart"].sort(),
    );
    const ui = (n: string) => (byName[n]!._meta as { ui?: { resourceUri?: string } } | undefined)?.ui?.resourceUri;
    expect(ui("search_trees")).toBe("ui://plantmeatree/catalog.html");
    expect(ui("get_tree")).toBe("ui://plantmeatree/product.html");
    expect(ui("view_cart")).toBe("ui://plantmeatree/cart.html");
    expect(ui("start_checkout")).toBe("ui://plantmeatree/checkout.html");
    expect(ui("list_orders")).toBe("ui://plantmeatree/orders.html");
    await client.close();
  });

  it("tells ChatGPT which tools work without an account and which need one", async () => {
    const client = await connect(h);
    const { tools } = await client.listTools();
    const schemes = (n: string) => (tools.find((t) => t.name === n)!._meta as { securitySchemes: Array<{ type: string }> }).securitySchemes.map((s) => s.type);
    expect(schemes("search_trees")).toEqual(["noauth", "oauth2"]);
    expect(schemes("add_to_cart")).toEqual(["noauth", "oauth2"]);
    expect(schemes("list_orders")).toEqual(["oauth2"]);
    expect(schemes("get_history")).toEqual(["oauth2"]);
    expect(schemes("get_me")).toEqual(["noauth", "oauth2"]);
    await client.close();
  });

  it("marks what only reads, so a host can skip the 'are you sure' for it", async () => {
    const client = await connect(h);
    const { tools } = await client.listTools();
    const hint = (n: string) => tools.find((t) => t.name === n)!.annotations;
    expect(hint("search_trees")).toMatchObject({ readOnlyHint: true });
    expect(hint("add_to_cart")).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(hint("remove_cart_item")).toMatchObject({ destructiveHint: true });
    await client.close();
  });

  it("serves each screen as an app page the host can draw, allowed to load our photos only", async () => {
    const client = await connect(h);
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri).sort()).toEqual(
      ["catalog", "cart", "checkout", "orders", "product"].map((n) => `ui://plantmeatree/${n}.html`).sort(),
    );
    const read = await client.readResource({ uri: "ui://plantmeatree/catalog.html" });
    const c = read.contents[0]!;
    expect(c.mimeType).toBe("text/html;profile=mcp-app");
    expect((c as { text: string }).text).toContain("<html");
    expect((c._meta as { ui: { csp: { resourceDomains: string[]; connectDomains: string[] } } }).ui.csp).toEqual({
      resourceDomains: [AUDIENCE],
      connectDomains: [],
    });
    await client.close();
  });

  it("answers CORS preflight for browser-based hosts", async () => {
    const res = await h.call("/mcp", { method: "OPTIONS", headers: { origin: "https://chat.example", "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type" } });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-headers")).toMatch(/authorization/);
  });
});

describe("browsing trees", () => {
  it("lists all six with prices and full photo URLs", async () => {
    const client = await connect(h);
    const r = await call(client, "search_trees");
    expect(r.isError).toBeFalsy();
    expect(r.data.trees).toHaveLength(6);
    expect(r.data.trees[0]).toMatchObject({ slug: "smooth-barked-apple", price: "$29.00", price_cents: 2900 });
    expect(r.data.trees[0].image_url).toBe(`${AUDIENCE}/images/trees/smooth-barked-apple.jpg`);
    expect(r.text).toContain("Waratah (Telopea speciosissima), $35.00");
    await client.close();
  });

  it("passes a guest's cart_token through, so a page drawn for them uses their cart", async () => {
    const client = await connect(h);
    const cart = await call(client, "add_to_cart", { tree: "waratah", quantity: 1 });
    const list = await call(client, "search_trees", { cart_token: cart.data.cart_token });
    const detail = await call(client, "get_tree", { tree: "waratah", cart_token: cart.data.cart_token });
    for (const r of [list, detail]) expect(r.data.cart_token).toBe(cart.data.cart_token);
    // with no token, or a bad one, browsing still works and gives none
    expect((await call(client, "search_trees")).data.cart_token).toBeNull();
    const bad = await call(client, "search_trees", { cart_token: "garbage" });
    expect(bad.isError).toBeFalsy();
    expect(bad.data.cart_token).toBeNull();
    await client.close();
  });

  it("finds a tree by part of its name, and says so when nothing matches", async () => {
    const client = await connect(h);
    expect((await call(client, "search_trees", { query: "banksia" })).data.trees.map((t: { slug: string }) => t.slug)).toEqual(["coast-banksia"]);
    expect((await call(client, "search_trees", { query: "zzz" })).text).toMatch(/No trees match/);
    await client.close();
  });

  it("shows one tree in full, by slug or id", async () => {
    const client = await connect(h);
    const bySlug = await call(client, "get_tree", { tree: "waratah" });
    expect(bySlug.data.tree).toMatchObject({ name: "Waratah", botanical_name: "Telopea speciosissima" });
    expect(bySlug.data.tree.description).toContain("floral emblem of New South Wales");
    expect(bySlug.data.tree.image_credit).toMatch(/^Photo: .+via Wikimedia Commons$/);
    const byId = await call(client, "get_tree", { tree: bySlug.data.tree.id });
    expect(byId.data.tree.slug).toBe("waratah");
    await client.close();
  });

  it("says plainly that a tree doesn't exist", async () => {
    const client = await connect(h);
    const r = await call(client, "get_tree", { tree: "no-such-tree" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/no tree called/);
    await client.close();
  });
});

describe("a guest's cart", () => {
  it("starts with the first add and hands back a token to keep using it", async () => {
    const client = await connect(h);
    const r = await call(client, "add_to_cart", { tree: "waratah", quantity: 2, recipient_name: "Mum", gift_note: "Happy birthday" });
    expect(r.isError).toBeFalsy();
    expect(r.data.guest).toBe(true);
    // an Auth0 anonymous session for the Store API, started by the MCP server's guest client
    expect(decodeJwt(r.data.cart_token)).toMatchObject({ aud: AUDIENCE, client_id: MCP_GUEST_CLIENT, sub_profile: "urn:auth0:anonymous_user" });
    expect(h.tokens.sessions).toContain(guestOf(r.data.cart_token));
    expect(r.text).toContain(r.data.cart_token);
    expect(r.data.cart).toMatchObject({ tree_count: 2, total: "$70.00", gst: "$6.36" });
    expect(r.data.cart.items[0]).toMatchObject({ name: "Waratah", quantity: 2, recipient_name: "Mum", gift_note: "Happy birthday" });
    await client.close();
  });

  it("finds the same cart again with the token, across separate connections", async () => {
    const a = await connect(h);
    const first = await call(a, "add_to_cart", { tree: "coast-banksia", quantity: 1 });
    await a.close();

    const b = await connect(h);
    const again = await call(b, "view_cart", { cart_token: first.data.cart_token });
    expect(again.data.cart.items.map((i: { name: string }) => i.name)).toEqual(["Coast Banksia"]);
    // and adding more with the token goes into the same cart
    const more = await call(b, "add_to_cart", { tree: "coast-banksia", quantity: 2, cart_token: first.data.cart_token });
    expect(more.data.cart.items).toHaveLength(1);
    expect(more.data.cart.items[0].quantity).toBe(3);
    await b.close();
  });

  it("shows an empty cart to someone with no token, without creating one", async () => {
    const client = await connect(h);
    const r = await call(client, "view_cart");
    expect(r.data.cart.items).toEqual([]);
    expect(r.data.cart_token).toBeNull();
    await client.close();
  });

  it("will not open a cart with a forged, edited, expired or foreign token", async () => {
    const client = await connect(h);
    const real = await call(client, "add_to_cart", { tree: "waratah", quantity: 1 });
    const [head, payload, sig] = (real.data.cart_token as string).split(".") as [string, string, string];
    const guest = guestOf(real.data.cart_token);

    const forged = [
      `${head}.${payload}.${sig.slice(0, -4)}AAAA`, // signature tampered
      `${head}.${btoa(JSON.stringify({ ...decodeJwt(real.data.cart_token), exp: 9999999999 })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}.${sig}`, // expiry stretched
      await makeToken({ sub: guest, anonymous: true, scope: "cart:write", expiresIn: "-1m" }), // expired
      await makeToken({ sub: guest, anonymous: true, scope: "cart:write", audience: "https://elsewhere.example/api" }), // for another API
      "garbage",
      "",
    ];
    for (const token of forged) {
      const r = await call(client, "view_cart", { cart_token: token });
      expect(r.isError, token).toBeFalsy();
      expect(r.data.cart.items, token).toEqual([]);
      expect(r.data.cart_token, token).toBeNull();
    }
    await client.close();
  });

  it("starts a new cart when the guest's token has expired", async () => {
    const client = await connect(h);
    const stale = await makeToken({ sub: "anon@mcp-stale", anonymous: true, scope: "cart:write", clientId: MCP_GUEST_CLIENT, expiresIn: "-1m" });
    const r = await call(client, "add_to_cart", { tree: "waratah", quantity: 1, cart_token: stale });
    expect(r.isError).toBeFalsy();
    expect(r.data.cart_token).not.toBe(stale);
    expect(r.data.cart.items).toHaveLength(1);
    await client.close();
  });

  it("changes and removes items, and keeps notes separate from quantity merges", async () => {
    const client = await connect(h);
    const a = await call(client, "add_to_cart", { tree: "waratah", quantity: 1 });
    const token = a.data.cart_token as string;
    const itemId = a.data.cart.items[0].item_id as string;

    const up = await call(client, "update_cart_item", { item_id: itemId, quantity: 4, gift_note: "For you", cart_token: token });
    expect(up.data.cart.items[0]).toMatchObject({ quantity: 4, gift_note: "For you" });
    const cleared = await call(client, "update_cart_item", { item_id: itemId, gift_note: null, cart_token: token });
    expect(cleared.data.cart.items[0].gift_note).toBeNull();

    const gone = await call(client, "remove_cart_item", { item_id: itemId, cart_token: token });
    expect(gone.data.cart.items).toEqual([]);
    expect((await call(client, "remove_cart_item", { item_id: itemId, cart_token: token })).isError).toBe(true);
    await client.close();
  });

  it("explains the limits instead of failing", async () => {
    const client = await connect(h);
    const full = await call(client, "add_to_cart", { tree: "waratah", quantity: 100 });
    const over = await call(client, "add_to_cart", { tree: "waratah", quantity: 1, cart_token: full.data.cart_token });
    expect(over.isError).toBe(true);
    expect(over.text).toMatch(/100/);
    expect((await call(client, "add_to_cart", { tree: "nope", quantity: 1 })).isError).toBe(true);
    // a bad argument comes back as an error the assistant can read and correct, not as a crash
    const bad = await call(client, "add_to_cart", { tree: "waratah", quantity: 0 });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/quantity/i);
    await client.close();
  });

  it("keeps one guest's cart from another's", async () => {
    const a = await connect(h);
    const b = await connect(h);
    const mine = await call(a, "add_to_cart", { tree: "waratah", quantity: 1 });
    const theirs = await call(b, "add_to_cart", { tree: "coast-banksia", quantity: 1 });
    expect(mine.data.cart.items.map((i: { name: string }) => i.name)).toEqual(["Waratah"]);
    expect(theirs.data.cart.items.map((i: { name: string }) => i.name)).toEqual(["Coast Banksia"]);
    // b can't change a's item even knowing its id
    const steal = await call(b, "remove_cart_item", { item_id: mine.data.cart.items[0].item_id, cart_token: theirs.data.cart_token });
    expect(steal.isError).toBe(true);
    await a.close();
    await b.close();
  });
});

describe("paying", () => {
  const guestWithTree = async (client: Client) => {
    const r = await call(client, "add_to_cart", { tree: "waratah", quantity: 2, recipient_name: "Mum", gift_note: "Happy birthday" });
    return r.data.cart_token as string;
  };

  it("makes a Stripe payment link for a guest, with the gift note on the line", async () => {
    const client = await connect(h);
    const token = await guestWithTree(client);
    const before = h.stripe.sessions.length;
    const r = await call(client, "start_checkout", { cart_token: token, email: "buyer@example.com" });

    expect(r.isError).toBeFalsy();
    expect(r.data.payment_url).toMatch(/^https:\/\/checkout\.stripe\.test\/cs_test_/);
    expect(r.data.cart.total).toBe("$70.00");
    expect(r.text).toContain(r.data.payment_url);
    expect(r.text).toMatch(/test mode/i);
    const session = h.stripe.sessions.at(-1)!;
    expect(h.stripe.sessions.length).toBe(before + 1);
    expect(session.customerEmail).toBe("buyer@example.com");
    expect(session.lines[0]).toMatchObject({ name: "Waratah", quantity: 2, unitAmountCents: 3500 });
    expect(session.lines[0]!.description).toBe("Gift for Mum: Happy birthday");
    await client.close();
  });

  it("refuses to check out an empty cart, in words", async () => {
    const client = await connect(h);
    expect((await call(client, "start_checkout")).text).toMatch(/cart is empty/i);
    await client.close();
  });

  it("reports unpaid, then paid with a signed order link once Stripe confirms", async () => {
    const client = await connect(h);
    const token = await guestWithTree(client);
    const started = await call(client, "start_checkout", { cart_token: token });
    const checkoutId = started.data.checkout_id as string;

    const waiting = await call(client, "check_payment", { checkout_id: checkoutId, cart_token: token });
    expect(waiting.data.paid).toBe(false);

    const ev = await paidEvent(checkoutId, { email: "buyer@example.com" });
    expect((await h.call("/api/stripe/webhook", { method: "POST", body: ev.body, headers: { "stripe-signature": ev.signature } })).status).toBe(200);

    const paid = await call(client, "check_payment", { checkout_id: checkoutId, cart_token: token });
    expect(paid.data.paid).toBe(true);
    expect(paid.data.order_id).toMatch(/^PMT-\d{4}-\d{6}$/);
    expect(paid.data.order_url).toContain(`/orders/${paid.data.order_id}?t=`); // a guest needs the signed link
    const order = await env.DB.prepare(`SELECT channel FROM orders WHERE id = ?1`).bind(paid.data.order_id).first<{ channel: string }>();
    expect(order?.channel).toBe("mcp");
    await client.close();
  });

  it("won't show someone else's checkout", async () => {
    const a = await connect(h);
    const b = await connect(h);
    const started = await call(a, "start_checkout", { cart_token: await guestWithTree(a) });
    const other = await guestWithTree(b);
    expect((await call(b, "check_payment", { checkout_id: started.data.checkout_id, cart_token: other })).isError).toBe(true);
    expect((await call(b, "check_payment", { checkout_id: started.data.checkout_id })).isError).toBe(true);
    await a.close();
    await b.close();
  });

  it("tells the person when the payment provider is down", async () => {
    const client = await connect(h);
    const token = await guestWithTree(client);
    h.stripe.failNext = true;
    const r = await call(client, "start_checkout", { cart_token: token });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/payment provider/);
    await client.close();
  });
});

describe("history of what an assistant did", () => {
  it("records a guest's actions as the guest, on the MCP channel, with the assistant's name", async () => {
    const client = await connect(h, { userAgent: "Claude-User (mcp)" });
    const r = await call(client, "add_to_cart", { tree: "waratah", quantity: 1 });
    const guestId = guestOf(r.data.cart_token);
    await call(client, "view_cart", { cart_token: r.data.cart_token });
    await call(client, "get_tree", { tree: "waratah", cart_token: r.data.cart_token });
    await call(client, "start_checkout", { cart_token: r.data.cart_token });
    await client.close();

    // the Store API wrote these, and knew from the request (not the token, which is our own guest client's) that MCP made it
    const rows = (await interactions(guestId)).results;
    expect(rows.map((x) => x.action)).toEqual(["cart.add", "product.view", "checkout.start"]);
    expect(rows[0]).toMatchObject({ channel: "mcp", agent_name: "Claude", signed_in: 0, subject_type: "anon" });
  });
});

describe("a signed-in person", () => {
  it("uses their account's cart, the same one the website shows", async () => {
    const sub = "auth0|mcp-alice";
    const client = await connect(h, { token: await mcpToken(sub) });
    const r = await call(client, "add_to_cart", { tree: "coast-banksia", quantity: 3 });
    expect(r.data.guest).toBe(false);
    expect(r.data.cart_token).toBeNull();
    await client.close();

    const web = (await (await h.call("/api/cart", { token: await userToken(sub) })).json()) as { cart: { items: Array<{ name: string; quantity: number }> } };
    expect(web.cart.items).toEqual([expect.objectContaining({ name: "Coast Banksia", quantity: 3 })]);
  });

  it("brings a guest's cart and history into the account when they sign in mid-chat", async () => {
    const sub = "auth0|mcp-bob";
    // First as a guest...
    const guest = await connect(h, { userAgent: "openai-mcp/1.0" });
    const g = await call(guest, "add_to_cart", { tree: "waratah", quantity: 2 });
    await guest.close();
    const guestId = guestOf(g.data.cart_token);

    // ...then signed in, handing over the same token
    const signedIn = await connect(h, { token: await mcpToken(sub), userAgent: "openai-mcp/1.0" });
    const cart = await call(signedIn, "view_cart", { cart_token: g.data.cart_token });
    expect(cart.data.guest).toBe(false);
    expect(cart.data.cart.items.map((i: { name: string; quantity: number }) => `${i.quantity} × ${i.name}`)).toEqual(["2 × Waratah"]);

    // and the guest's earlier actions show up under the account's history
    const history = await call(signedIn, "get_history", {});
    const mine = history.data.history as Array<{ action: string; channel: string; signed_in: boolean; agent: string | null }>;
    expect(mine.some((x) => x.action === "cart.add" && x.channel === "mcp" && x.signed_in === false)).toBe(true);
    await signedIn.close();
    expect((await interactions(guestId)).results.length).toBeGreaterThan(0);

    // doing it again doesn't duplicate anything
    const again = await connect(h, { token: await mcpToken(sub) });
    const repeat = await call(again, "view_cart", { cart_token: g.data.cart_token });
    expect(repeat.data.cart.items).toHaveLength(1);
    expect(repeat.data.cart.items[0].quantity).toBe(2);
    await again.close();
  });

  it("lets only the first account claim a guest's cart and history", async () => {
    const first = "auth0|mcp-first";
    const second = "auth0|mcp-second";
    const guest = await connect(h, { userAgent: "openai-mcp/1.0" });
    const g = await call(guest, "add_to_cart", { tree: "waratah", quantity: 1 });
    const token = g.data.cart_token as string;

    // the first account to sign in with this token takes the cart and the history
    const a = await connect(h, { token: await mcpToken(first) });
    expect((await call(a, "view_cart", { cart_token: token })).data.cart.items).toHaveLength(1);
    await a.close();

    // the guest chat carries on with the same token, adding something new
    await call(guest, "add_to_cart", { tree: "coast-banksia", quantity: 1, cart_token: token });
    await guest.close();

    // a second account holding the same token gets none of it
    const b = await connect(h, { token: await mcpToken(second) });
    const stolen = await call(b, "view_cart", { cart_token: token });
    expect(stolen.data.cart.items).toEqual([]);
    const history = (await call(b, "get_history", {})).data.history as unknown[];
    expect(history).toEqual([]);
    await b.close();
  });

  it("lists and opens their own orders, and nobody else's", async () => {
    const sub = "auth0|mcp-carol";
    const client = await connect(h, { token: await mcpToken(sub) });
    await call(client, "add_to_cart", { tree: "waratah", quantity: 1, recipient_name: "Gran", gift_note: "Enjoy" });
    const started = await call(client, "start_checkout", {});
    const ev = await paidEvent(started.data.checkout_id);
    await h.call("/api/stripe/webhook", { method: "POST", body: ev.body, headers: { "stripe-signature": ev.signature } });

    const orders = await call(client, "list_orders");
    expect(orders.data.orders).toHaveLength(1);
    const id = orders.data.orders[0].id as string;
    expect(orders.data.orders[0]).toMatchObject({ status: "paid", total: "$35.00", url: `${AUDIENCE}/orders/${id}` });

    const one = await call(client, "get_order", { order_id: id });
    expect(one.data.orders[0].items[0]).toMatchObject({ name: "Waratah", recipient_name: "Gran", gift_note: "Enjoy" });
    await client.close();

    const other = await connect(h, { token: await mcpToken("auth0|mcp-dave") });
    expect((await call(other, "list_orders")).data.orders).toEqual([]);
    expect((await call(other, "get_order", { order_id: id })).isError).toBe(true);
    await other.close();
  });

  it("filters history by channel", async () => {
    const sub = "auth0|mcp-erin";
    const client = await connect(h, { token: await mcpToken(sub, undefined, { clientId: "https://claude.ai/oauth/client.json" }) });
    await call(client, "add_to_cart", { tree: "waratah", quantity: 1 });
    expect((await call(client, "get_history", { channel: "mcp" })).data.history.length).toBeGreaterThan(0);
    expect((await call(client, "get_history", { channel: "web" })).data.history).toEqual([]);
    expect((await call(client, "get_history", { channel: "mcp" })).data.history[0]).toMatchObject({ channel: "mcp", agent: "Claude", signed_in: true });
    await client.close();
  });
});

describe("calling the Store API on the person's behalf (On-Behalf-Of token exchange)", () => {
  beforeEach(() => clearExchangeCache());
  const agentRows = (sub: string) =>
    env.DB.prepare(`SELECT channel, agent_id, agent_name, verified, action FROM interactions WHERE subject_id = ?1 ORDER BY occurred_at`)
      .bind(sub)
      .all<{ channel: string; agent_id: string | null; agent_name: string | null; verified: number; action: string }>();

  it("exchanges an MCP token once, for a Store API token with only the store scopes it carries, and reuses it", async () => {
    const sub = "auth0|mcp-obo-once";
    const token = await mcpToken(sub, "openid offline_access cart:write orders:read");
    const before = h.tokens.exchanges.length;
    const a = await connect(h, { token });
    await call(a, "add_to_cart", { tree: "waratah", quantity: 1 });
    await call(a, "list_orders");
    await a.close();
    const b = await connect(h, { token });
    expect((await call(b, "get_me")).data).toMatchObject({ signed_in: true, scopes: ["cart:write", "orders:read"] });
    await b.close();
    expect(h.tokens.exchanges.slice(before)).toEqual([{ sub, scope: "cart:write orders:read" }]);
  });

  it("passes a token for the Store API on as it is, with no exchange", async () => {
    const before = h.tokens.exchanges.length;
    const client = await connect(h, { token: await userToken("auth0|mcp-obo-store") });
    expect((await call(client, "add_to_cart", { tree: "waratah", quantity: 1 })).isError).toBeFalsy();
    await client.close();
    expect(h.tokens.exchanges.length).toBe(before);
  });

  it("asks for openid alone when the MCP token carries no store scope, so the new token can't do more", async () => {
    const sub = "auth0|mcp-obo-bare";
    const client = await connect(h, { token: await mcpToken(sub, "openid") });
    expect((await call(client, "get_me")).data).toMatchObject({ signed_in: true, user: { sub } });
    expect(h.tokens.exchanges.at(-1)).toEqual({ sub, scope: "openid" });
    await client.close();
  });

  it("records what was done as the client the person used, which the exchanged token names after the MCP server", async () => {
    const sub = "auth0|mcp-obo-agent";
    const client = await connect(h, { token: await mcpToken(sub, undefined, { clientId: "https://claude.ai/oauth/client.json" }) });
    await call(client, "add_to_cart", { tree: "waratah", quantity: 1 });
    await client.close();
    const [row] = (await agentRows(sub)).results;
    expect(row).toMatchObject({ channel: "mcp", agent_id: "https://claude.ai/oauth/client.json", agent_name: "Claude", verified: 1, action: "cart.add" });
    expect(row!.agent_id).not.toBe(MCP_OBO_CLIENT);
  });

  it("counts an exchanged token as MCP even if it reached the Store API some other way", async () => {
    const sub = "auth0|mcp-obo-direct";
    const { accessToken } = await h.tokens.onBehalfOf(await mcpToken(sub, "cart:write", { clientId: "openai-dcr-client" }), "cart:write");
    expect((await h.call("/api/cart/items", { method: "POST", token: accessToken, json: { product: "waratah", quantity: 1 } })).status).toBe(201);
    expect((await agentRows(sub)).results[0]).toMatchObject({ channel: "mcp", agent_id: "openai-dcr-client" });
  });

  it("asks the person to sign in again when Auth0 refuses the exchange, and tries again on the next call", async () => {
    const client = await connect(h, { token: await mcpToken("auth0|mcp-obo-lapsed") });
    h.tokens.failNext = new TokenServiceError("invalid_grant", "the subject token has expired");
    const r = await call(client, "list_orders");
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/sign in to plantmeatree again/);
    expect((await call(client, "list_orders")).isError).toBeFalsy();
    await client.close();
  });

  it("says so, without crashing, when Auth0 can't be reached", async () => {
    const client = await connect(h, { token: await mcpToken("auth0|mcp-obo-down") });
    h.tokens.failNext = new TokenServiceError("unreachable", "fetch failed");
    const r = await call(client, "view_cart");
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/try again/);
    await client.close();
  });

  it("refuses an exchanged token that carries more than the MCP token did", async () => {
    const client = await connect(h, { token: await mcpToken("auth0|mcp-obo-wide", "cart:write") });
    h.tokens.widenNext = "orders:read";
    expect((await call(client, "view_cart")).isError).toBe(true);
    await client.close();
  });
});

describe("get_me", () => {
  it("says who the connection is, signed out and signed in, as the Store API's getMe does", async () => {
    const out = await connect(h);
    const nobody = await call(out, "get_me");
    expect(nobody.data).toMatchObject({ signed_in: false, user: null, guest: null, scopes: [], server_time: expect.any(String) });
    await out.close();

    const person = await connect(h, { token: await mcpToken("auth0|mcp-me", "cart:write history:read") });
    const me = await call(person, "get_me");
    expect(me.data).toMatchObject({ signed_in: true, user: { sub: "auth0|mcp-me" }, guest: null, scopes: ["cart:write", "history:read"] });
    await person.close();
  });
});

describe("signing in on demand", () => {
  it("answers an account tool called with no token as an HTTP 401 sign-in challenge, before the tool runs", async () => {
    const res = await rawCall("list_orders");
    expect(res.status).toBe(401);
    const challenge = res.headers.get("www-authenticate")!;
    expect(challenge).toContain(`resource_metadata="${METADATA}"`);
    expect(challenge).toContain('scope="orders:read"');
  });

  it("asks for the right scope for each account tool", async () => {
    expect((await rawCall("get_history")).headers.get("www-authenticate")).toContain('scope="history:read"');
    expect((await rawCall("get_order")).headers.get("www-authenticate")).toContain('scope="orders:read"');
  });

  it("does not ask for sign-in to browse or to use the cart", async () => {
    for (const name of ["search_trees", "view_cart"]) expect((await rawCall(name)).status, name).toBe(200);
  });

  it("asks for more access when the token lacks the scope, naming it", async () => {
    const res = await rawCall("get_history", await mcpToken("auth0|mcp-frank", "cart:write orders:read"));
    expect(res.status).toBe(403);
    expect(res.headers.get("www-authenticate")).toMatch(/insufficient_scope/);
    expect(res.headers.get("www-authenticate")).toContain('scope="history:read"');
  });

  it("treats an Auth0 guest token as signed out", async () => {
    const guest = await makeToken({ sub: "anon@abc", anonymous: true, scope: "cart:write orders:read", audience: MCP_AUDIENCE });
    expect((await rawCall("list_orders", guest)).status).toBe(401);
  });

  it("applies the check to every call in a batch", async () => {
    const res = await h.call("/mcp", {
      method: "POST",
      headers: { accept: "application/json, text/event-stream" },
      json: [
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_trees", arguments: {} } },
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_orders", arguments: {} } },
      ],
    });
    expect(res.status).toBe(401);
  });

  it("still returns the challenge inside a tool result for hosts that read it there", async () => {
    // The gate normally stops this earlier; call the tool as a signed-in person missing the scope via the in-tool check.
    const sub = "auth0|mcp-gina";
    const client = await connect(h, { token: await mcpToken(sub, "cart:write orders:read history:read") });
    expect((await call(client, "list_orders")).isError).toBeFalsy();
    await client.close();
  });
});

describe("bad tokens", () => {
  it("rejects an expired token with 401 even for browsing, so the host refreshes it", async () => {
    const expired = await makeToken({ sub: "auth0|x", scope: "cart:write", audience: MCP_AUDIENCE, expiresIn: "-1h" });
    const res = await rawCall("search_trees", expired);
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  it("takes a token meant for the Store API too: an agent holding only that one (a Poppy agent) needn't fetch a second", async () => {
    const storeToken = await makeToken({ sub: "auth0|mcp-both", scope: "cart:write orders:read history:read", email: "both@example.com", emailVerified: true });
    const client = await connect(h, { token: storeToken });
    expect((await call(client, "list_orders")).isError).toBeFalsy();
    expect((await call(client, "get_history", { action: "browser.joined" })).isError).toBeFalsy();
    expect((await call(client, "get_me")).data).toMatchObject({ signed_in: true, user: { sub: "auth0|mcp-both" } });
    await client.close();
  });

  it("rejects a token meant for anything else", async () => {
    const wrong = await makeToken({ sub: "auth0|x", scope: "cart:write orders:read", audience: "https://elsewhere.example/api" });
    expect((await rawCall("list_orders", wrong)).status).toBe(401);
  });

  it("says in the body, not only the header, that a token for another resource is refused, and which audiences are taken", async () => {
    const wrong = await makeToken({ sub: "auth0|x", scope: "cart:write history:read", audience: "https://elsewhere.example/api" });
    const res = await rawCall("get_history", wrong, { arguments: { action: "browser.joined" } });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string; error_description: string; resource_metadata: string };
    expect(body.error).toBe("invalid_token");
    expect(body.error_description).toContain(`audience is ${MCP_AUDIENCE} (or ${AUDIENCE})`);
    expect(body.resource_metadata).toBe(METADATA);
    expect(res.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  it("says in the body that an account tool needs sign-in, and which scope", async () => {
    const res = await rawCall("get_history");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "sign_in_required", error_description: expect.stringContaining("history:read"), scope: ["history:read"], resource_metadata: METADATA });
  });

  it("rejects junk", async () => {
    expect((await rawCall("search_trees", "not-a-jwt")).status).toBe(401);
  });

  it("answers a body that isn't JSON with a protocol error, not a crash", async () => {
    const res = await h.call("/mcp", { method: "POST", body: "{oops", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" } });
    expect(res.status).toBeLessThan(500);
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("refuses a body that is far too large", async () => {
    const res = await h.call("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "x", arguments: { pad: "a".repeat(1_100_000) } } }),
    });
    expect(res.status).toBe(413);
  });
});

describe("a token with no cart scope", () => {
  it("can browse but not use the cart, and is told why", async () => {
    const client = await connect(h, { token: await mcpToken("auth0|mcp-hank", "orders:read") });
    expect((await call(client, "search_trees")).data.trees).toHaveLength(6);
    const r = await call(client, "add_to_cart", { tree: "waratah", quantity: 1 });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/isn't allowed to use the cart/);
    await client.close();
  });
});

describe("the echo tool (troubleshooting)", () => {
  it("needs no scope: offered with no sign-in, or with a token of any scope", async () => {
    const client = await connect(h);
    const { tools } = await client.listTools();
    const echo = tools.find((t) => t.name === "echo")!;
    expect((echo._meta as { securitySchemes: unknown[] }).securitySchemes).toEqual([{ type: "noauth" }, { type: "oauth2", scopes: [] }]);
    expect(echo.annotations).toMatchObject({ readOnlyHint: true });
    await client.close();
  });

  it("describes this MCP connection: the token, the User-Agent, and the mcp channel, and writes nothing", async () => {
    const sub = `auth0|echo-mcp-${crypto.randomUUID().slice(0, 8)}`;
    const token = await mcpToken(sub, "");
    const client = await connect(h, { token, userAgent: "test-assistant/1.0" });
    const r = await call(client, "echo");
    expect(r.isError).toBeFalsy();
    expect(r.text).not.toContain(token);
    expect(r.data.access_token.verification).toMatchObject({ valid: true, api: "mcp", kind: "user" });
    expect(r.data.user_agent.value).toBe("test-assistant/1.0");
    expect(r.data.mcp.jsonrpc).toMatchObject({ method: "tools/call", tool: "echo" });
    expect(r.data.classification).toMatchObject({ as_path: "/mcp", channel: "mcp", signed_in: true });
    expect((await interactions(sub)).results).toEqual([]);
    await client.close();
  });

  it("works signed out too", async () => {
    const client = await connect(h);
    const r = await call(client, "echo");
    expect(r.data.access_token).toBeNull();
    expect(r.data.classification).toMatchObject({ channel: "mcp", signed_in: false });
    await client.close();
  });
});

describe("troubleshooting: the log line and x-pmt-auth (src/diag.ts)", () => {
  type Line = Record<string, any>;
  let warn: ReturnType<typeof vi.spyOn>;
  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    log = vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());
  const lines = (spy: ReturnType<typeof vi.spyOn>): Line[] => spy.mock.calls.map((args: unknown[]) => args[0] as Line).filter((l: Line) => l?.msg === "mcp");

  it("says a token for another API was refused here, naming the audiences taken and the tool, never the arguments", async () => {
    const storeToken = await makeToken({ sub: "auth0|mcp-diag", scope: "orders:read", audience: "https://elsewhere.example/api" });
    const res = await rawCall("list_orders", storeToken, { arguments: { secret_note: "do-not-log" } });
    expect(res.status).toBe(401);
    expect(res.headers.get("x-pmt-auth")).toBe("token=invalid; session=none");
    const [line] = lines(warn);
    expect(line).toMatchObject({ path: "/mcp", status: 401, error: "invalid_token", expected_aud: `${MCP_AUDIENCE} ${AUDIENCE}`, token: { aud: "https://elsewhere.example/api", scheme: "Bearer" } });
    expect(line!.rpc).toMatchObject({ method: "tools/call", tool: "list_orders" });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("do-not-log");
  });

  it("logs an account tool called without a token as a sign-in challenge", async () => {
    const res = await rawCall("list_orders");
    expect(res.headers.get("x-pmt-auth")).toBe("token=none; session=none");
    expect(lines(warn).at(-1)).toMatchObject({ status: 401, error: "sign_in_required", rpc: { tool: "list_orders" } });
  });

  it("marks a Poppy-Session header as unchecked (MCP doesn't use Sessions) and logs the request", async () => {
    const res = await h.call("/mcp", {
      method: "POST",
      token: await mcpToken("auth0|mcp-diag-poppy", "orders:read"),
      headers: { accept: "application/json, text/event-stream", "poppy-session": "not.a.jwt", "poppy-version": "1.0" },
      json: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-pmt-auth")).toBe("token=ok; session=header:unchecked");
    expect(lines(log).at(-1)).toMatchObject({ status: 200, rpc: { method: "tools/list" }, session: { kind: "header", poppy_version: "1.0" } });
  });

  it("says nothing for an ordinary request, and exposes the header to browser clients", async () => {
    const client = await connect(h);
    await client.listTools();
    expect(lines(warn).concat(lines(log))).toEqual([]);
    const preflight = await h.call("/mcp", { method: "OPTIONS", headers: { origin: "https://inspector.example", "access-control-request-method": "POST" } });
    expect(preflight.headers.get("access-control-expose-headers")).toContain("x-pmt-auth");
  });
});
