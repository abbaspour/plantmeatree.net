import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import {
  CHANNELS,
  INTERACTION_ACTIONS,
  MAX_GIFT_NOTE,
  MAX_QUANTITY,
  MAX_RECIPIENT_NAME,
  type Cart,
  type InteractionRow,
  type Order,
  type Product,
  SCOPES,
} from "@plantmeatree/shared";
import { z } from "zod";
import { TokenServiceError } from "../auth0-tokens.js";
import { echoDocument, echoEnabled, logEcho } from "../echo.js";
import { LIVEMODE } from "../stripe/client.js";
import { TOOL_ACCESS, type ToolName } from "./access.js";
import type { McpContext } from "./context.js";
import { answer, cartView, failure, historyView, orderView, signInChallenge, treeDetail, treeSummary } from "./results.js";
import type { StoreReply } from "./store-api.js";
import { WIDGET } from "./widgets.js";

/** Where the protected-resource metadata lives, so a host knows where to sign in. */
export const mcpMetadataUrl = (origin: string): string => `${origin}/.well-known/oauth-protected-resource/mcp`;

const cartToken = z
  .string()
  .optional()
  .describe(
    "For people who are NOT signed in: the cart_token from an earlier result, so the same cart is used. Leave it out the first time. " +
      "Signed-in people don't need it, but pass it once after signing in so what they did as a guest moves to their account.",
  );

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const writes = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

/** What ChatGPT reads to decide whether to offer sign-in: public, optionally with an account; or account only. */
function security(name: ToolName) {
  const a = TOOL_ACCESS[name];
  return a.kind === "public"
    ? { securitySchemes: [{ type: "noauth" }, { type: "oauth2", scopes: [SCOPES.cartWrite] }] }
    : { securitySchemes: [{ type: "oauth2", scopes: [...a.scopes] }] };
}

/** Thrown inside a tool to answer with this result instead: a refusal from the Store API, worded for the assistant. */
class Refusal extends Error {
  constructor(readonly result: CallToolResult) {
    super("refused");
  }
}

/** A tool that can be refused, or find that the person's token can no longer be exchanged. */
async function guarded(ctx: McpContext, fn: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Refusal) return e.result;
    if (e instanceof TokenServiceError) {
      console.error("mcp token service", e.code, e.message);
      if (e.needsSignIn) return signInChallenge(mcpMetadataUrl(ctx.env.ORIGIN), [], "The person's sign-in has lapsed. They need to sign in to plantmeatree again.");
      return failure("plantmeatree's sign-in service can't be reached right now. Please try again in a moment.");
    }
    throw e;
  }
}

/**
 * The body of a Store API answer, or a `Refusal` in words: a sign-in the host can start, a scope the connection lacks, the
 * payment provider being down, or the Store API's own explanation (an empty cart, a bad quantity, an unknown tree). `forbidden`
 * says what a connection without the scope may not do.
 */
function body<T>(ctx: McpContext, r: StoreReply<T>, scopes: readonly string[], forbidden = "do that"): T {
  if (r.ok) return r.body;
  const meta = mcpMetadataUrl(ctx.env.ORIGIN);
  if (r.status === 401) throw new Refusal(signInChallenge(meta, scopes, "The person needs to sign in to plantmeatree first."));
  if (r.status === 403 && r.error === "insufficient_scope") {
    throw new Refusal(signInChallenge(meta, scopes, `This connection isn't allowed to ${forbidden}. It needs: ${scopes.join(", ")}.`));
  }
  if (r.error === "payment_provider_error") throw new Refusal(failure("The payment provider can't be reached right now. Please try again in a moment."));
  if (r.status >= 500) throw new Error(`the Store API answered ${r.status} ${r.error}`);
  throw new Refusal(failure(r.description || r.error));
}

/** A guest with no cart (no cart_token, or one that has expired) gets the Store API's sign-in answer: for the cart, that means none. */
const noGuestCart = (ctx: McpContext, r: StoreReply<unknown>): boolean => !ctx.store.signedIn && !r.ok && r.status === 401;

const guestNote = (token: string | null): string =>
  token ? ` Remember this cart_token and pass it to later calls so the same cart is used: ${token}` : "";

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

export function registerTools(server: McpServer, ctx: McpContext): void {
  const { env, store } = ctx;
  const CART = [SCOPES.cartWrite];
  const cartBody = <T>(r: StoreReply<T>) => body(ctx, r, CART, "use the cart");

  // ---- Browsing (public) -------------------------------------------------------------------------------------

  registerAppTool(
    server,
    "search_trees",
    {
      title: "Browse trees",
      description:
        "Lists the native Australian trees that can be planted, with prices. Use it to browse or to find a tree by name. " +
        "Every tree is planted in Greater Sydney and looked after for two years. Prices are in Australian dollars and include GST.",
      inputSchema: z.object({
        query: z.string().max(80).optional().describe("Part of a tree's common or botanical name, such as 'banksia'. Leave out to list them all."),
        cart_token: cartToken,
      }),
      annotations: { title: "Browse trees", ...readOnly },
      _meta: { ui: { resourceUri: WIDGET.catalog.uri }, ...security("search_trees") },
    },
    ({ query, cart_token }) =>
      guarded(ctx, async () => {
        // A guest's cart_token goes along, so a page drawn for them adds to the same cart (and the search is in their history)
        const { reply, cartToken: token } = await store.call<{ products: Product[] }>("GET", `/products${query ? `?q=${encodeURIComponent(query)}` : ""}`, { cartToken: cart_token });
        const trees = body(ctx, reply, []).products.map((p) => treeSummary(env, p));
        const text = trees.length
          ? `${plural(trees.length, "tree")}:\n${trees.map((t) => `- ${t.name} (${t.botanical_name}), ${t.price}: ${t.short_description}`).join("\n")}`
          : `No trees match “${query}”.`;
        return answer(text, { trees, query: query ?? null, cart_token: token });
      }),
  );

  registerAppTool(
    server,
    "get_tree",
    {
      title: "Tree details",
      description:
        "Shows one tree in full: its story, how big it grows, when it flowers, where it grows best, and its price. " +
        "Use it when the person wants to know more about a tree, or is ready to choose it.",
      inputSchema: z.object({
        tree: z.string().min(1).max(100).describe("The tree's slug (such as 'waratah') or id, from search_trees."),
        cart_token: cartToken,
      }),
      annotations: { title: "Tree details", ...readOnly },
      _meta: { ui: { resourceUri: WIDGET.product.uri }, ...security("get_tree") },
    },
    ({ tree, cart_token }) =>
      guarded(ctx, async () => {
        const { reply, cartToken: token } = await store.call<{ product: Product }>("GET", `/products/${encodeURIComponent(tree)}`, { cartToken: cart_token });
        if (!reply.ok && reply.status === 404) return failure(`There is no tree called “${tree}”. Use search_trees to see what's available.`);
        const d = treeDetail(env, body(ctx, reply, []).product);
        return answer(`${d.name} (${d.botanical_name}), ${d.price}.\n\n${d.description}`, { tree: d, cart_token: token });
      }),
  );

  // ---- The cart (public: a guest's cart is found by cart_token, a signed-in person's by their account) --------------

  const cartAnswer = (cart: Cart | null, token: string | null, headline: string) => {
    const view = cartView(env, cart);
    const lines = view.items.map((i) => `- ${i.quantity} × ${i.name}${i.recipient_name ? ` for ${i.recipient_name}` : ""}${i.gift_note ? ` (note: “${i.gift_note}”)` : ""} [item_id ${i.item_id}], ${i.line_total}`);
    const text = view.items.length
      ? `${headline}\nCart (${plural(view.tree_count, "tree")}, ${view.total} including ${view.gst} GST):\n${lines.join("\n")}${guestNote(token)}`
      : `${headline}\nThe cart is empty.${guestNote(token)}`;
    return answer(text, { cart: view, cart_token: token, guest: !store.signedIn });
  };

  registerAppTool(
    server,
    "view_cart",
    {
      title: "View cart",
      description: "Shows what is in the person's cart, with the total. Use it before checking out or when they ask what they have chosen.",
      inputSchema: z.object({ cart_token: cartToken }),
      annotations: { title: "View cart", ...readOnly },
      _meta: { ui: { resourceUri: WIDGET.cart.uri }, ...security("view_cart") },
    },
    (args) =>
      guarded(ctx, async () => {
        const { reply, cartToken: token } = await store.call<{ cart: Cart }>("GET", "/cart", { cartToken: args.cart_token, cart: true });
        if (noGuestCart(ctx, reply)) return cartAnswer(null, null, "");
        return cartAnswer(cartBody(reply).cart, token, "");
      }),
  );

  registerAppTool(
    server,
    "add_to_cart",
    {
      title: "Add a tree to the cart",
      description:
        "Adds trees to the cart. The person can add a gift note and the name of who it's for, which we put on the order. " +
        "Adding the same tree with the same note again increases the quantity. Nothing is charged until they pay at checkout.",
      inputSchema: z.object({
        tree: z.string().min(1).max(100).describe("The tree's slug or id, from search_trees."),
        quantity: z.number().int().min(1).max(MAX_QUANTITY).describe(`How many trees, 1 to ${MAX_QUANTITY}.`),
        gift_note: z.string().max(MAX_GIFT_NOTE).optional().describe(`A gift message, up to ${MAX_GIFT_NOTE} characters. Only if the person wants one.`),
        recipient_name: z.string().max(MAX_RECIPIENT_NAME).optional().describe("Who the tree is a gift for, if it is one."),
        cart_token: cartToken,
      }),
      annotations: { title: "Add to cart", ...writes },
      _meta: { ui: { resourceUri: WIDGET.cart.uri }, ...security("add_to_cart") },
    },
    (args) =>
      guarded(ctx, async () => {
        const { reply, cartToken: token } = await store.call<{ cart: Cart; product_name: string }>("POST", "/cart/items", {
          json: { product: args.tree, quantity: args.quantity, gift_note: args.gift_note, recipient_name: args.recipient_name },
          cartToken: args.cart_token,
          startGuest: true,
        });
        const { cart, product_name } = cartBody(reply);
        return cartAnswer(cart, token, `Added ${args.quantity} × ${product_name}.`);
      }),
  );

  registerAppTool(
    server,
    "update_cart_item",
    {
      title: "Change a cart item",
      description: "Changes the quantity, gift note or recipient of one item in the cart. Use the item_id shown by view_cart. Send null to clear a note.",
      inputSchema: z.object({
        item_id: z.string().min(1).describe("The item_id from the cart."),
        quantity: z.number().int().min(1).max(MAX_QUANTITY).optional(),
        gift_note: z.string().max(MAX_GIFT_NOTE).nullable().optional(),
        recipient_name: z.string().max(MAX_RECIPIENT_NAME).nullable().optional(),
        cart_token: cartToken,
      }),
      annotations: { title: "Change a cart item", ...writes },
      _meta: { ui: { resourceUri: WIDGET.cart.uri }, ...security("update_cart_item") },
    },
    ({ item_id, cart_token, ...patch }) =>
      guarded(ctx, async () => {
        const { reply, cartToken: token } = await store.call<{ cart: Cart; product_name: string }>("PATCH", `/cart/items/${encodeURIComponent(item_id)}`, { json: patch, cartToken: cart_token, cart: true });
        if (noGuestCart(ctx, reply)) return failure("There is no such item in the cart.");
        const { cart, product_name } = cartBody(reply);
        return cartAnswer(cart, token, `Updated ${product_name}.`);
      }),
  );

  registerAppTool(
    server,
    "remove_cart_item",
    {
      title: "Remove from cart",
      description: "Takes one item out of the cart. Use the item_id shown by view_cart.",
      inputSchema: z.object({ item_id: z.string().min(1).describe("The item_id from the cart."), cart_token: cartToken }),
      annotations: { title: "Remove from cart", readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
      _meta: { ui: { resourceUri: WIDGET.cart.uri }, ...security("remove_cart_item") },
    },
    ({ item_id, cart_token }) =>
      guarded(ctx, async () => {
        const { reply, cartToken: token } = await store.call<{ cart: Cart; product_name: string }>("DELETE", `/cart/items/${encodeURIComponent(item_id)}`, { cartToken: cart_token, cart: true });
        if (noGuestCart(ctx, reply)) return failure("There is no such item in the cart.");
        const { cart, product_name } = cartBody(reply);
        return cartAnswer(cart, token, `Removed ${product_name}.`);
      }),
  );

  // ---- Paying ---------------------------------------------------------------------------------------------------------

  registerAppTool(
    server,
    "start_checkout",
    {
      title: "Check out",
      description:
        "Gets the cart ready to pay and returns a secure Stripe payment link. The assistant never handles card details: " +
        "give the person the link, or show the Pay button, and they pay themselves. Payment is in test mode, so no card is charged. " +
        "Afterwards use check_payment to see whether it went through.",
      inputSchema: z.object({
        email: z.string().email().max(254).optional().describe("Where to send the tax invoice. Optional: Stripe asks for it on the payment page if it's left out."),
        name: z.string().max(120).optional().describe("The buyer's name for the invoice. Optional."),
        cart_token: cartToken,
      }),
      annotations: { title: "Check out", ...writes },
      _meta: { ui: { resourceUri: WIDGET.checkout.uri }, ...security("start_checkout") },
    },
    ({ email, name, cart_token }) =>
      guarded(ctx, async () => {
        type Started = { checkout: { id: string; cart_id: string; expires_at: string }; cart: Cart; url: string };
        const { reply, cartToken: token } = await store.call<Started>("POST", "/checkout", { json: { buyer: { name, email } }, cartToken: cart_token, cart: true });
        if (noGuestCart(ctx, reply) || (!reply.ok && reply.error === "cart_empty")) return failure("The cart is empty. Add a tree first.");
        const { checkout, url, cart: frozen } = cartBody(reply);
        const cart = cartView(env, frozen);
        return answer(
          `Ready to pay ${cart.total} (including ${cart.gst} GST). Give the person this secure payment link, and tell them it's test mode (card 4242 4242 4242 4242): ${url}` +
            ` Their checkout id is ${checkout.id}; use check_payment afterwards.${guestNote(token)}`,
          { checkout_id: checkout.id, cart_id: checkout.cart_id, livemode: LIVEMODE, payment_url: url, cart, cart_token: token, expires_at: checkout.expires_at },
        );
      }),
  );

  server.registerTool(
    "check_payment",
    {
      title: "Check a payment",
      description: "Says whether a checkout has been paid, and links to the order once it has. Use it after the person says they've paid.",
      inputSchema: z.object({ checkout_id: z.string().min(1).describe("The checkout id from start_checkout."), cart_token: cartToken }),
      annotations: { title: "Check a payment", ...readOnly },
      _meta: { ...security("check_payment") },
    },
    ({ checkout_id, cart_token }) =>
      guarded(ctx, async () => {
        type Status = { checkout: { id: string; cart_id: string; status: string }; order: { id: string; url: string } | null };
        const { reply } = await store.call<Status>("GET", `/checkout/${encodeURIComponent(checkout_id)}`, { cartToken: cart_token, cart: true });
        if (noGuestCart(ctx, reply) || (!reply.ok && reply.status === 404)) return failure("There is no such checkout for this person.");
        const { checkout, order } = cartBody(reply);
        if (!order) return answer(`Not paid yet (checkout is ${checkout.status}). Ask the person to finish on the payment page, then check again.`, { paid: false, status: checkout.status, checkout_id: checkout.id, cart_id: checkout.cart_id, livemode: LIVEMODE });
        return answer(`Paid. The order is ${order.id}; a tax invoice has been emailed. Order page: ${order.url}`, { paid: true, order_id: order.id, order_url: order.url, checkout_id: checkout.id, cart_id: checkout.cart_id, livemode: LIVEMODE });
      }),
  );

  // ---- Their account (signed in only; the HTTP gate asks for sign-in before these run) ----------------------------------

  registerAppTool(
    server,
    "list_orders",
    {
      title: "My orders",
      description: "Lists the signed-in person's past orders, newest first, with their status.",
      inputSchema: z.object({}),
      annotations: { title: "My orders", ...readOnly },
      _meta: { ui: { resourceUri: WIDGET.orders.uri }, ...security("list_orders") },
    },
    () =>
      guarded(ctx, async () => {
        const { reply } = await store.call<{ orders: Order[] }>("GET", "/orders");
        const views = body(ctx, reply, TOOL_ACCESS.list_orders.scopes).orders.map((o) => orderView(env, o, `${env.ORIGIN}/orders/${o.id}`));
        const text = views.length
          ? `${plural(views.length, "order")}:\n${views.map((o) => `- ${o.id}: ${o.status}, ${o.total}, ${o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}`).join("\n")}`
          : "No orders yet.";
        return answer(text, { orders: views });
      }),
  );

  registerAppTool(
    server,
    "get_order",
    {
      title: "Order details",
      description: "Shows one of the signed-in person's orders in full, including gift notes and the invoice link.",
      inputSchema: z.object({ order_id: z.string().min(1).describe("An order id such as PMT-2026-000123, from list_orders.") }),
      annotations: { title: "Order details", ...readOnly },
      _meta: { ui: { resourceUri: WIDGET.orders.uri }, ...security("get_order") },
    },
    ({ order_id }) =>
      guarded(ctx, async () => {
        const { reply } = await store.call<{ order: Order }>("GET", `/orders/${encodeURIComponent(order_id)}`);
        // someone else's order is indistinguishable from one that doesn't exist
        if (!reply.ok && reply.status === 404) return failure(`There is no order ${order_id} on this account.`);
        const v = orderView(env, body(ctx, reply, TOOL_ACCESS.get_order.scopes).order, `${env.ORIGIN}/orders/${order_id}`);
        return answer(
          `Order ${v.id}: ${v.status}, ${v.total}. ${v.items.map((i) => `${i.quantity} × ${i.name}${i.recipient_name ? ` for ${i.recipient_name}` : ""}${i.gift_note ? ` (“${i.gift_note}”)` : ""}`).join("; ")}.${v.invoice_pdf_url ? ` Invoice: ${v.invoice_pdf_url}` : ""}`,
          { orders: [v] },
        );
      }),
  );

  server.registerTool(
    "get_history",
    {
      title: "Activity history",
      description:
        "Lists what has been done on the signed-in person's account, newest first: on the website, through an assistant like this one, " +
        "or as a guest before signing in. Use it when they ask what was done, or by whom.",
      inputSchema: z.object({
        channel: z.enum(CHANNELS).optional().describe("Only things done this way, such as 'web' or 'mcp'."),
        action: z.enum(INTERACTION_ACTIONS).optional().describe("Only this kind of action, such as 'cart.add'."),
        limit: z.number().int().min(1).max(50).optional().describe("How many to return. Default 20."),
        cursor: z.string().optional().describe("The next_cursor from the previous page."),
      }),
      annotations: { title: "Activity history", ...readOnly },
      _meta: { ...security("get_history") },
    },
    ({ channel, action, limit, cursor }) =>
      guarded(ctx, async () => {
        const q = new URLSearchParams({ limit: String(limit ?? 20) });
        if (channel) q.set("channel", channel);
        if (action) q.set("action", action);
        if (cursor) q.set("cursor", cursor);
        const { reply } = await store.call<{ items: InteractionRow[]; next_cursor: string | null }>("GET", `/me/history?${q}`);
        const page = body(ctx, reply, TOOL_ACCESS.get_history.scopes, "see the history");
        const rows = page.items.map(historyView);
        const text = rows.length
          ? rows.map((r) => `- ${r.when}: ${r.agent ?? r.channel}${r.signed_in ? "" : " (as a guest)"}, ${r.action}: ${r.details}`).join("\n") + (page.next_cursor ? `\n(More available: next_cursor ${page.next_cursor})` : "")
          : "Nothing recorded yet.";
        return answer(text, { history: rows, next_cursor: page.next_cursor });
      }),
  );

  server.registerTool(
    "get_me",
    {
      title: "Who am I",
      description:
        "Says who this connection is: the signed-in person's profile, or that it is a guest, and the scopes the access token carries. " +
        "Works without signing in. The Store API's getMe answer.",
      inputSchema: z.object({}),
      annotations: { title: "Who am I", ...readOnly },
      _meta: { ...security("get_me") },
    },
    () =>
      guarded(ctx, async () => {
        type Me = { signed_in: boolean; user: { name?: string | null; email?: string | null } | null; guest: unknown; scopes: string[] };
        const { reply } = await store.call<Me>("GET", "/me");
        const me = body(ctx, reply, []);
        const who = me.user ? `Signed in as ${me.user.name ?? me.user.email ?? "an account"}.` : `Not signed in${ctx.auth ? " (a guest token)" : ""}.`;
        return answer(`${who} Scopes: ${me.scopes.join(", ") || "none"}.`, me);
      }),
  );

  // ---- Troubleshooting (while ECHO_ENABLED) ------------------------------------------------------------------

  if (echoEnabled(env)) {
    server.registerTool(
      "echo",
      {
        title: "Echo the request",
        description:
          "Troubleshooting only, not for shopping. Shows what plantmeatree makes of this connection: the decoded access token and whether it " +
          "verifies, the MCP headers, the User-Agent, the network it came from, and how the store records it. Never shows raw tokens.",
        inputSchema: z.object({}),
        annotations: { title: "Echo the request", ...readOnly },
        // no scope: it works with no token, or with a token of any scope
        _meta: { securitySchemes: [{ type: "noauth" }, { type: "oauth2", scopes: [] }] },
      },
      async () => {
        // The server is stateless, so there is no initialize to name the client: the User-Agent stands in for it
        const doc = await echoDocument(env, ctx.deps, ctx.requestHeadersOnly(), ctx.requestId, {
          path: "/mcp",
          jsonrpc: { jsonrpc: "2.0", method: "tools/call", tool: "echo", client_name: null },
        });
        return answer(logEcho(doc), doc as unknown as Record<string, unknown>);
      },
    );
  }
}
