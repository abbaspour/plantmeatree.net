import { classify } from "@plantmeatree/channel";
import {
  type CheckoutRecord,
  completePaidCheckout,
  getCart,
  getCheckout,
  getOrderById,
  linkAlias,
  orderOwner,
  ownerOfCart,
  setCheckoutStatus,
  checkoutIdOfOrder,
} from "@plantmeatree/core";
import { type Cart, DomainError, MAX_QUANTITY } from "@plantmeatree/shared";
import { Hono } from "hono";
import { z } from "zod";
import { addToCart, replaceCartLines } from "../actions/cart.js";
import type { Actor } from "../actions/actor.js";
import { openCheckout, paymentPage } from "../actions/checkout.js";
import type { Auth, AppEnv } from "../app-context.js";
import { readBearer, resourceMetadataUrl, syncAccount } from "../auth.js";
import { stripeFrom } from "../checkout-flow.js";
import { orderUrl } from "../email/drain.js";
import { json } from "../http.js";
import { settlePaidOrder } from "../settle.js";
import { StripeError } from "../stripe/client.js";
import { sha256Hex, verifyToken } from "../tokens.js";
import { type Tracking, record } from "../track.js";
import { UcpError, ucpErrorResponse } from "./errors.js";
import { type Verified, contentDigest, signMessage, verifyRequest } from "./httpsig.js";
import { businessKey } from "./keys.js";
import { type PlatformProfile, REFRESH_FLOOR_MS, parseUcpAgent, platformProfile } from "./platform.js";
import { CAPABILITY, HANDLER_ID, type Negotiated, UCP_SCOPES, negotiate } from "./profile.js";
import { type UcpMessage, checkoutView, errorBody, errorMessage, infoMessage, orderView } from "./views.js";
import { handlerSchema, handlerSpec } from "./handler-docs.js";
import { echoCapabilitySchema, echoCapabilitySpec, echoDocument, echoEnabled, echoResponse } from "../echo.js";

type UcpEnv = {
  Bindings: AppEnv["Bindings"];
  Variables: AppEnv["Variables"] & {
    platform: PlatformProfile;
    neg: Negotiated;
    /** the request carried a valid RFC 9421 signature from the platform named in `UCP-Agent` */
    verified: boolean;
    body: Uint8Array;
  };
};

export const ucp = new Hono<UcpEnv>();

// ---- Documents that anyone may read: the payment handler's description and the browser hand-off -----------------------------

ucp.get("/handlers/stripe_test", (c) => new Response(handlerSpec(c.env), { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=300" } }));
ucp.get("/handlers/stripe_test/schema.json", (c) => json(handlerSchema(c.env), 200, { "cache-control": "public, max-age=300" }));

// The echo capability's description and schema (troubleshooting, while ECHO_ENABLED; src/echo.ts)
ucp.get("/capabilities/echo", (c) =>
  echoEnabled(c.env) ? new Response(echoCapabilitySpec(c.env), { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=300" } }) : json({ code: "not_found", content: "Not found" }, 404),
);
ucp.get("/capabilities/echo/schema.json", (c) =>
  echoEnabled(c.env) ? json(echoCapabilitySchema(c.env), 200, { "cache-control": "public, max-age=300" }) : json({ code: "not_found", content: "Not found" }, 404),
);

/**
 * Where `continue_url` leads: the buyer's own browser. It opens Stripe's payment page for the checkout and sends them
 * there. The link is signed, so it only works for someone who was given it.
 */
ucp.get("/continue/:id", async (c) => {
  const id = c.req.param("id");
  const token = c.req.query("t") ?? "";
  const text = (status: number, message: string) => new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  if (!(await verifyToken(c.env.ORDER_LINK_SECRET, "ucp-continue", id, token))) return text(404, "This link isn't valid.");
  const checkout = await getCheckout(c.env.DB, id);
  if (!checkout) return text(404, "This link isn't valid.");
  if (checkout.status === "completed") {
    const order = (await c.env.DB.prepare(`SELECT id FROM orders WHERE checkout_id = ?1`).bind(id).first<{ id: string }>())?.id;
    return order ? c.redirect(await orderUrl(c.env, order, null), 302) : text(200, "This order is already paid.");
  }
  if (checkout.status === "canceled" || isExpired(checkout)) return text(410, "This checkout has ended. Ask your assistant to start a new one.");
  const cart = await getCart(c.env.DB, checkout.cart_id);
  try {
    return c.redirect(await paymentPage(c.env, c.get("deps"), checkout, cart), 302);
  } catch (e) {
    if (e instanceof StripeError) return text(502, "We could not reach the payment provider. Please try again in a moment.");
    throw e;
  }
});

// ---- Every other request: who is calling, and are they who they say ---------------------------------------------------------

/** The platform, and whether it proved it. A signature is optional; one that is present must be good. */
ucp.use("*", async (c, next) => {
  const deps = c.get("deps");
  const url = parseUcpAgent(c.req.header("ucp-agent"));
  let platform = await platformProfile(url, deps);
  const neg = negotiate(platform);

  const body = new Uint8Array(await c.req.raw.clone().arrayBuffer());
  let verified = false;
  if (c.req.header("signature") || c.req.header("signature-input")) {
    let result: Verified = await verifyRequest(c.req.raw, body, platform.keys);
    if (!result.ok && result.code === "key_not_found" && Date.now() - platform.fetchedAt >= REFRESH_FLOOR_MS) {
      // The platform may have rotated its key: look once more, but no more than once a minute
      platform = await platformProfile(url, deps, { refresh: true });
      result = await verifyRequest(c.req.raw, body, platform.keys);
    }
    if (!result.ok) {
      throw new UcpError(result.code === "digest_mismatch" || result.code === "algorithm_unsupported" ? 400 : 401, result.code, result.why);
    }
    verified = true;
  }

  // A token, if there is one, is checked now so a stale one is refreshed instead of silently treated as a guest.
  // A platform's own client-credentials token (guest checkout) is welcome but is no buyer: the request stays a guest's.
  const bearer = await readBearer(c.env, deps, c.req.header("authorization"), c.env.API_AUDIENCE, { clientTokens: true });
  if (bearer.kind === "invalid") throw new UcpError(401, "invalid_token", bearer.why, challenge(c.env, { error: "invalid_token", error_description: bearer.why }));
  c.set("auth", bearer.kind === "ok" && !bearer.auth.anonymous ? bearer.auth : null);

  // Identity binding: a token issued to one platform can't be used by another
  const auth = c.get("auth");
  if (auth?.clientId && /^https:\/\//.test(auth.clientId) && new URL(auth.clientId).origin !== new URL(url).origin) {
    throw new UcpError(403, "identity_conflict", "the access token was issued to a different platform than the one named in UCP-Agent");
  }

  c.set("platform", platform);
  c.set("neg", neg);
  c.set("verified", verified);
  c.set("body", body);
  await next();
});

/** Signs what we send back, so the platform can tell it came from us (UCP recommends it for completing a checkout). */
ucp.use("*", async (c, next) => {
  await next();
  const key = await businessKey(c.env);
  const res = c.res;
  if (!key || !res.headers.get("content-type")?.includes("json")) return;
  const body = new Uint8Array(await res.clone().arrayBuffer());
  const headers = new Headers(res.headers);
  if (body.length) headers.set("content-digest", await contentDigest(body));
  const names = body.length ? ["@status", "content-digest", "content-type"] : ["@status"];
  Object.entries(await signMessage(key, { method: c.req.method, url: new URL(c.req.url), headers, status: res.status }, names)).forEach(([k, v]) => headers.set(k, v));
  c.res = new Response(body.length ? body : null, { status: res.status, headers });
});

/** Replays the first answer to a repeated `Idempotency-Key`; a different body under the same key is refused. */
ucp.use("*", async (c, next) => {
  const key = c.req.header("idempotency-key");
  if (!key || !(c.req.method === "POST" || c.req.method === "PUT")) return next();
  const scope = `${c.get("platform").url}|${c.req.method} ${new URL(c.req.url).pathname}`;
  const hash = await sha256Hex(new TextDecoder().decode(c.get("body")));
  let seen: { request_hash: string; status: number; response: string } | null;
  try {
    seen = await c.env.DB.prepare(`SELECT request_hash, status, response FROM idempotency WHERE scope = ?1 AND key = ?2`).bind(scope, key).first();
  } catch {
    throw new UcpError(503, "idempotency_unavailable", "we can't check idempotency keys right now; try again shortly", { "retry-after": "5" });
  }
  if (seen) {
    if (seen.request_hash !== hash) throw new UcpError(409, "idempotency_conflict", "that Idempotency-Key was used with a different request");
    return new Response(seen.response, { status: seen.status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  }
  await next();
  if (c.res.status >= 500) return;
  const response = await c.res.clone().text();
  try {
    await c.env.DB.prepare(`INSERT OR IGNORE INTO idempotency (scope, key, request_hash, status, response) VALUES (?1, ?2, ?3, ?4, ?5)`)
      .bind(scope, key, hash, c.res.status, response)
      .run();
  } catch {
    throw new UcpError(503, "idempotency_unavailable", "we couldn't record that request; check the checkout before trying again", { "retry-after": "5" });
  }
});

ucp.onError((e, c) => {
  if (e instanceof UcpError) return ucpErrorResponse(e);
  if (e instanceof DomainError) return json({ code: e.code, content: e.message }, e.status, { "cache-control": "no-store" });
  if (e instanceof StripeError) {
    console.error("stripe error", e.status, e.message);
    return json({ code: "payment_provider_error", content: "we could not reach the payment provider" }, 503, { "retry-after": "10" });
  }
  console.error("unhandled UCP error", c.get("requestId"), e);
  return json({ code: "server_error", content: "something went wrong" }, 500);
});

// ---- Helpers ---------------------------------------------------------------------------------------------------------------

function challenge(env: AppEnv["Bindings"], extra: Record<string, string> = {}): Record<string, string> {
  const q = (v: string) => `"${v.replace(/["\\]/g, "")}"`;
  const parts = { realm: env.AUTH_ISSUER, ...extra, resource_metadata: resourceMetadataUrl(env) };
  return { "www-authenticate": `Bearer ${Object.entries(parts).map(([k, v]) => `${k}=${q(v)}`).join(", ")}`, "cache-control": "no-store" };
}

const newGuestId = (): string => `ucg_${[...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;

const isExpired = (r: CheckoutRecord): boolean => r.status !== "completed" && new Date(r.expires_at).getTime() < Date.now();

type Ctx = import("hono").Context<UcpEnv>;

/** How this request looks to the history log: UCP, from this platform, verified or not. */
function trackingFor(c: Ctx, guestId: string, auth: Auth | null): Tracking {
  const cls = classify({
    path: new URL(c.req.url).pathname,
    claims: auth ? { sub: auth.sub, client_id: auth.clientId ?? undefined } : undefined,
    ucp: { verified: c.get("verified"), profileUrl: c.get("platform").url, guestId },
  });
  return {
    env: c.env,
    waitUntil: (p) => c.executionCtx.waitUntil(p),
    cls,
    requestId: c.get("requestId"),
    userAgent: c.req.header("user-agent"),
    ip: c.req.header("cf-connecting-ip"),
  };
}

/** Who is acting, for the store actions: the guest id that owns the cart, and the account if the buyer linked one. */
function actorFor(c: Ctx, guestId: string, auth: Auth | null): Actor {
  const tracking = trackingFor(c, guestId, auth);
  const cls = tracking.cls;
  return {
    env: c.env,
    deps: c.get("deps"),
    owner: { type: "agent", id: guestId },
    sub: auth?.sub ?? null,
    email: auth?.emailVerified ? (auth.email ?? undefined) : undefined,
    cls,
    // Even when the platform didn't prove itself, the buyer's own history is kept (marked unverified)
    track: (i) => record(tracking, { ...i, subject: auth ? undefined : { type: "ucp_guest", id: guestId } }),
  };
}

/** A linked account counts for checkout only if the buyer agreed to that scope. */
function linkedAccount(c: Ctx): Auth | null {
  const a = c.get("auth");
  return a && a.scopes.includes(UCP_SCOPES.checkoutManage) ? a : null;
}

function requireCapability(c: Ctx, name: string): Response | null {
  const neg = c.get("neg");
  if (neg.capabilities.has(name)) return null;
  const body = errorBody(c.env, neg, [], [errorMessage("capabilities_incompatible", "No compatible capabilities in the intersection", "unrecoverable")], c.env.ORIGIN);
  return json(body, 200, { "cache-control": "no-store" });
}

async function bodyOf<S extends z.ZodType>(c: Ctx, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(c.get("body")) || "{}");
  } catch {
    throw new UcpError(400, "invalid_request", "the body must be JSON");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new UcpError(400, "invalid_request", `${issue?.path.length ? `${issue.path.join(".")}: ` : ""}${issue?.message ?? "invalid"}`);
  }
  return parsed.data;
}

const LineItems = z
  .array(z.object({ id: z.string().max(100).optional(), item: z.object({ id: z.string().min(1).max(100) }), quantity: z.number().int().min(1).max(MAX_QUANTITY) }))
  .min(1)
  .max(20);

const BuyerIn = z
  .object({ email: z.string().email().max(254).optional(), first_name: z.string().max(60).optional(), last_name: z.string().max(60).optional() })
  .optional();

const buyerOf = (b: z.infer<typeof BuyerIn>) => ({
  ...(b?.email ? { email: b.email } : {}),
  ...([b?.first_name, b?.last_name].filter(Boolean).length ? { name: [b?.first_name, b?.last_name].filter(Boolean).join(" ") } : {}),
});

/** What went wrong with the items, said the UCP way (HTTP 200, `messages`). Anything else is not ours to explain. */
function itemProblem(e: unknown): UcpMessage | null {
  if (!(e instanceof DomainError)) return null;
  if (e.code === "product_not_found") return errorMessage("item_unavailable", "That tree is not for sale.", "unrecoverable", "$.line_items");
  if (e.code === "quantity_limit") return errorMessage("quantity_limit", e.message, "recoverable", "$.line_items");
  return null;
}

/** The checkout, if it is this platform's. Someone else's looks exactly like one that doesn't exist. */
async function checkoutOf(c: Ctx, id: string) {
  const record = await getCheckout(c.env.DB, id);
  if (!record || record.channel !== "ucp" || record.agent_id !== c.get("platform").url) return null;
  const owner = await ownerOfCart(c.env.DB, record.cart_id);
  if (!owner || owner.type !== "agent") return null;
  const cart: Cart = await getCart(c.env.DB, record.cart_id);
  // An unfinished checkout past its time is over, whether or not the sweep has marked it yet
  const status = isExpired(record) ? "canceled" : record.status;
  return { record, cart, guestId: owner.id, status };
}

const notFound = (c: Ctx, names: string[], what: string) =>
  json(errorBody(c.env, c.get("neg"), names, [errorMessage("not_found", `${what} not found.`, "unrecoverable")]), 200, { "cache-control": "no-store" });

const closed = (message: string) => errorMessage("invalid_state", message, "unrecoverable");

const noStore = { "cache-control": "no-store" };

// ---- Checkout ---------------------------------------------------------------------------------------------------------------

const CreateBody = z.object({ line_items: LineItems, buyer: BuyerIn });

ucp.post("/checkout-sessions", async (c) => {
  const refused = requireCapability(c, CAPABILITY.checkout);
  if (refused) return refused;
  const input = await bodyOf(c, CreateBody);
  const account = linkedAccount(c);
  const guestId = newGuestId();
  const actor = actorFor(c, guestId, account);

  const messages: UcpMessage[] = [];
  if (account) {
    // The buyer linked their account: their history and the order will belong to it
    await syncAccount(c.env, trackingFor(c, guestId, account), account);
    await linkAlias(c.env.DB, "ucp_guest", guestId, account.sub, "ucp-identity-linking");
  } else {
    messages.push(infoMessage("identity_optional", "Link your plantmeatree account to have this order and its history on your account."));
  }

  try {
    for (const line of input.line_items) await addToCart(actor, { product: line.item.id, quantity: line.quantity });
  } catch (e) {
    const problem = itemProblem(e);
    if (!problem) throw e;
    return json(errorBody(c.env, c.get("neg"), [CAPABILITY.checkout], [problem], c.env.ORIGIN), 200, noStore);
  }
  const { record, cart } = await openCheckout(actor, buyerOf(input.buyer));
  return json(await checkoutView({ env: c.env, neg: c.get("neg"), record, cart, messages }), 201, noStore);
});

ucp.get("/checkout-sessions/:id", async (c) => {
  const refused = requireCapability(c, CAPABILITY.checkout);
  if (refused) return refused;
  const found = await checkoutOf(c, c.req.param("id"));
  if (!found) return notFound(c, [CAPABILITY.checkout], "Checkout");
  const order = found.status === "completed" ? await orderOf(c, found.record.id) : null;
  return json(await checkoutView({ env: c.env, neg: c.get("neg"), record: found.record, cart: found.cart, status: found.status, order }), 200, noStore);
});

/** The order a checkout became, if it has. */
async function orderOf(c: Ctx, checkoutId: string): Promise<{ id: string; url: string } | null> {
  const row = await c.env.DB.prepare(`SELECT id, user_sub FROM orders WHERE checkout_id = ?1`).bind(checkoutId).first<{ id: string; user_sub: string | null }>();
  return row ? { id: row.id, url: await orderUrl(c.env, row.id, row.user_sub) } : null;
}

const UpdateBody = z.object({ line_items: LineItems, buyer: BuyerIn });

/** Update replaces the whole checkout, so a buyer that isn't sent is cleared. */
ucp.put("/checkout-sessions/:id", async (c) => {
  const refused = requireCapability(c, CAPABILITY.checkout);
  if (refused) return refused;
  const input = await bodyOf(c, UpdateBody);
  const found = await checkoutOf(c, c.req.param("id"));
  if (!found) return notFound(c, [CAPABILITY.checkout], "Checkout");
  const view = (record: CheckoutRecord, cart: Cart, messages: UcpMessage[], status?: string) =>
    checkoutView({ env: c.env, neg: c.get("neg"), record, cart, messages, status });
  if (found.status === "completed" || found.status === "canceled") {
    return json(await view(found.record, found.cart, [closed(`This checkout is ${found.status}, so it can't be changed.`)], found.status), 200, noStore);
  }

  const actor = actorFor(c, found.guestId, await accountOf(c, found.guestId));
  try {
    await replaceCartLines(actor, input.line_items.map((l) => ({ id: l.id, product: l.item.id, quantity: l.quantity })));
  } catch (e) {
    const problem = itemProblem(e);
    if (!problem) throw e;
    return json(await view(found.record, found.cart, [problem]), 200, noStore);
  }
  const { record, cart } = await openCheckout(actor, buyerOf(input.buyer), { quiet: true });
  await setCheckoutStatus(c.env.DB, record.id, "ready_for_complete");
  return json(await view({ ...record, status: "ready_for_complete" }, cart, []), 200, noStore);
});

/** The account this checkout's guest id was linked to, so later calls keep being attributed to it. */
async function accountOf(c: Ctx, guestId: string): Promise<Auth | null> {
  const auth = linkedAccount(c);
  if (!auth) return null;
  const row = await c.env.DB.prepare(`SELECT user_sub FROM identities WHERE alias_type = 'ucp_guest' AND alias_id = ?1`).bind(guestId).first<{ user_sub: string }>();
  return row?.user_sub === auth.sub ? auth : null;
}

const InstrumentIn = z.object({
  id: z.string().max(100).optional(),
  handler_id: z.string().max(100),
  type: z.string().max(40).optional(),
  credential: z.object({ type: z.string().max(60).optional(), token: z.string().max(200) }).passthrough(),
});
const CompleteBody = z.object({ payment: z.object({ instruments: z.array(InstrumentIn).max(10).optional() }).optional() }).passthrough();

ucp.post("/checkout-sessions/:id/complete", async (c) => {
  const refused = requireCapability(c, CAPABILITY.checkout);
  if (refused) return refused;
  const input = await bodyOf(c, CompleteBody);
  const found = await checkoutOf(c, c.req.param("id"));
  if (!found) return notFound(c, [CAPABILITY.checkout], "Checkout");
  const { record, cart } = found;
  const neg = c.get("neg");
  const show = (messages: UcpMessage[], status?: string, order?: { id: string; url: string } | null) =>
    checkoutView({ env: c.env, neg, record, cart, messages, status: status ?? found.status, order });

  if (found.status === "completed") return json(await show([], "completed", await orderOf(c, record.id)), 200, noStore);
  if (found.status === "canceled") return json(await show([closed("This checkout has ended, so it can't be completed.")]), 200, noStore);

  const actor = actorFor(c, found.guestId, await accountOf(c, found.guestId));
  /** The buyer pays on our page instead; the platform gets `continue_url` and tells them. */
  const escalate = async (code: string, content: string) => {
    await setCheckoutStatus(c.env.DB, record.id, "requires_escalation");
    actor.track({ action: "checkout.escalated", resource_type: "checkout", resource_id: record.id, summary: "The buyer was asked to finish paying on the website" });
    return json(await show([errorMessage(code, content, "requires_buyer_input")], "requires_escalation"), 200, noStore);
  };

  const instruments = input.payment?.instruments ?? [];
  if (instruments.length === 0) {
    return escalate("payment_required", "No payment was sent. The buyer can pay securely on our payment page; open continue_url for them.");
  }
  const [instrument] = instruments;
  if (instruments.length !== 1 || !instrument) {
    return json(await show([errorMessage("payment_failed", "Send exactly one payment instrument.", "recoverable", "$.payment.instruments")]), 200, noStore);
  }
  if (instrument.handler_id !== HANDLER_ID) {
    return json(await show([errorMessage("payment_failed", `Unknown payment handler. Use "${HANDLER_ID}" from our profile.`, "recoverable", "$.payment.instruments[0].handler_id")]), 200, noStore);
  }
  if (!/^pm_[A-Za-z0-9_]{3,100}$/.test(instrument.credential.token)) {
    return json(await show([errorMessage("payment_failed", "The credential must be a Stripe test PaymentMethod id, like pm_card_visa.", "recoverable", "$.payment.instruments[0].credential.token")]), 200, noStore);
  }
  // Charging a card on a platform's say-so needs proof of who the platform is
  if (!c.get("verified")) {
    return escalate("signature_required", "Paying through the API needs a signed request. The buyer can pay on our payment page; open continue_url for them.");
  }

  let intent;
  try {
    intent = await stripeFrom(c.env, c.get("deps")).payWithPaymentMethod({
      checkoutId: record.id,
      amountCents: record.total_cents,
      paymentMethod: instrument.credential.token,
      receiptEmail: record.buyer.email,
    });
  } catch (e) {
    // Stripe says why a card was refused in words meant for the buyer; a problem on its side isn't theirs to fix
    if (e instanceof StripeError && e.status >= 400 && e.status < 500) {
      return json(await show([errorMessage("payment_failed", e.message, "recoverable", "$.payment.instruments[0]")]), 200, noStore);
    }
    throw e;
  }
  if (intent.status !== "succeeded") {
    return escalate("payment_requires_action", "The card needs the buyer to confirm it. They can pay on our payment page; open continue_url for them.");
  }

  const { order, created } = await completePaidCheckout(c.env.DB, { checkoutId: record.id, paymentIntentId: intent.id, email: record.buyer.email, name: record.buyer.name });
  if (created) await settlePaidOrder(c.env, c.get("deps"), (p) => c.executionCtx.waitUntil(p), order, record.id);
  const owner = await orderOwner(c.env.DB, order.id);
  return json(await show([], "completed", { id: order.id, url: await orderUrl(c.env, order.id, owner?.user_sub ?? null) }), 200, noStore);
});

ucp.post("/checkout-sessions/:id/cancel", async (c) => {
  const refused = requireCapability(c, CAPABILITY.checkout);
  if (refused) return refused;
  const found = await checkoutOf(c, c.req.param("id"));
  if (!found) return notFound(c, [CAPABILITY.checkout], "Checkout");
  const { record, cart } = found;
  const view = (messages: UcpMessage[], status: string) => checkoutView({ env: c.env, neg: c.get("neg"), record, cart, messages, status });
  if (found.status === "completed") return json(await view([closed("This checkout is already paid, so it can't be canceled.")], "completed"), 200, noStore);
  await setCheckoutStatus(c.env.DB, record.id, "canceled");
  return json(await view([], "canceled"), 200, noStore);
});

// ---- Orders ---------------------------------------------------------------------------------------------------------------

ucp.get("/orders/:id", async (c) => {
  const refused = requireCapability(c, CAPABILITY.order);
  if (refused) return refused;
  const id = c.req.param("id");
  const auth = c.get("auth");
  const verified = c.get("verified");
  const neg = c.get("neg");

  // Order numbers are guessable, so who may ask is settled before we say whether one exists
  if (!auth && !verified) {
    throw new UcpError(401, "identity_required", "Sign in (link your account) or send a signed request to read an order.", challenge(c.env));
  }
  if (auth && !auth.scopes.includes(UCP_SCOPES.orderRead) && !verified) {
    throw new UcpError(403, "insufficient_scope", `This operation requires scope: ${UCP_SCOPES.orderRead}`, challenge(c.env, { error: "insufficient_scope", scope: UCP_SCOPES.orderRead }));
  }

  const order = await getOrderById(c.env.DB, id);
  const owner = order ? await orderOwner(c.env.DB, id) : null;
  const byBuyer = Boolean(order && auth?.scopes.includes(UCP_SCOPES.orderRead) && owner?.user_sub === auth.sub);
  const byPlatform = Boolean(order && verified && order.channel === "ucp" && order.agent_id === c.get("platform").url);
  if (!order || !(byBuyer || byPlatform)) return notFound(c, [CAPABILITY.order], "Order");

  const actor = actorFor(c, "order-read", byBuyer ? auth : null);
  // Reading an order is the buyer's own history; a platform reading by its own credentials isn't about a person
  if (byBuyer) actor.track({ action: "order.view", resource_type: "order", resource_id: id, summary: `Viewed order ${id}` });
  return json(await orderView(c.env, neg, order, owner?.user_sub ?? null, await checkoutIdOfOrder(c.env.DB, id)), 200, noStore);
});

// ---- Echo (troubleshooting, while ECHO_ENABLED) ----------------------------------------------------------------------------
// After the UCP middleware, so it reports what that established: the signature verified, and the negotiated capabilities.
// Not gated on the intersection: a platform needn't declare net.plantmeatree.www.diagnostics.echo to use it.

ucp.get("/echo", async (c) => {
  if (!echoEnabled(c.env)) return json({ code: "not_found", content: "Not found" }, 404, noStore);
  const neg = c.get("neg");
  const doc = await echoDocument(c.env, c.get("deps"), c.req.raw, c.get("requestId"), {
    ucp: { verified: c.get("verified"), version: neg.platform.version, capabilities: [...neg.capabilities].sort() },
  });
  return echoResponse(doc);
});
