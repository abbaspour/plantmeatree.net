import { setImagesOrigin } from "@plantmeatree/core";
import { DomainError } from "@plantmeatree/shared";
import { Hono } from "hono";
import type { AppEnv } from "./app-context.js";
import { cart } from "./api/cart.js";
import { checkout } from "./api/checkout.js";
import { me } from "./api/me.js";
import { session } from "./api/session.js";
import { orders } from "./api/orders.js";
import { products } from "./api/products.js";
import { stripeWebhook } from "./api/stripe-webhook.js";
import { authenticate, classifyRequest } from "./auth.js";
import { poppy, poppyDocuments } from "./poppy/routes.js";
import { poppyAccount, poppySession } from "./poppy/session.js";
import { runCron } from "./cron.js";
import type { Deps } from "./deps.js";
import { apiDiagnostics } from "./diag.js";
import type { Env } from "./env.js";
import { apiError, fromDomainError } from "./http.js";
import { echoDocument, echoEnabled, echoResponse } from "./echo.js";
import { images } from "./images.js";
import { authorizationServerPassThrough, discoveryResponse } from "./mcp/discovery.js";
import { mcp } from "./mcp/index.js";
import { profileResponse } from "./ucp/profile.js";
import { ucp } from "./ucp/routes.js";
import { StripeError } from "./stripe/client.js";

/** Builds the app. Tests pass fakes for Stripe, Resend and Auth0's keys; production passes nothing. */
export function createApp(deps: Deps = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use("*", async (c, next) => {
    c.set("deps", deps);
    c.set("dispatch", async (req) => app.fetch(req, c.env, c.executionCtx));
    setImagesOrigin(c.env.IMAGES_ORIGIN);
    c.set("requestId", c.req.header("x-request-id")?.slice(0, 64) ?? crypto.randomUUID());
    await next();
    // A response from fetch() or the ASSETS binding has read-only headers; copy it before adding ours
    try {
      c.res.headers.set("x-request-id", c.get("requestId"));
    } catch {
      c.res = new Response(c.res.body, c.res);
      c.res.headers.set("x-request-id", c.get("requestId"));
    }
  });

  // OAuth discovery for the API and for MCP, then the MCP endpoint itself
  app.route("/", poppyDocuments);
  app.get("/.well-known/ucp", (c) => profileResponse(c.env));
  app.get("/.well-known/oauth-authorization-server", (c) => authorizationServerPassThrough(c.env, c.get("deps")));
  app.use("/.well-known/*", async (c, next) => discoveryResponse(c.req.raw, c.env) ?? next());
  // Any other discovery document (mcp.json, security.txt, ...) doesn't exist. Not the website's index.html with a 200,
  // which an agent probing for it would take as there.
  app.all("/.well-known/*", () => apiError(404, "not_found"));
  app.route("/mcp", mcp);
  app.route("/ucp", ucp);
  app.route("/poppy", poppy);

  // Troubleshooting (src/echo.ts): what the store makes of this request. Before the /api middleware on purpose: a bad token or
  // Session is explained here instead of refused, and a Session's use isn't counted. ECHO_ENABLED switches it on.
  app.on(["GET", "POST"], "/api/echo", async (c) => {
    if (!echoEnabled(c.env)) return apiError(404, "not_found");
    const asPath = c.req.query("path");
    return echoResponse(await echoDocument(c.env, c.get("deps"), c.req.raw, c.get("requestId"), { path: asPath?.startsWith("/") ? asPath : undefined }));
  });

  app.use("/api/*", apiDiagnostics, authenticate, poppySession, classifyRequest, poppyAccount);
  app.route("/api/products", products);
  app.route("/api/cart", cart);
  app.route("/api/checkout", checkout);
  app.route("/api/orders", orders);
  app.route("/api/me", me);
  app.route("/api/session", session);
  app.route("/api/stripe/webhook", stripeWebhook);
  app.route("/images", images);

  app.all("/api/*", () => apiError(404, "not_found"));

  // Everything else is the website. Static assets normally answer first; this covers a Worker-first path.
  app.all("*", (c) => (c.env.ASSETS ? c.env.ASSETS.fetch(c.req.raw) : apiError(404, "not_found")));

  app.onError((e, c) => {
    if (e instanceof DomainError) return fromDomainError(e);
    if (e instanceof StripeError) {
      console.error("stripe error", e.status, e.message);
      return apiError(502, "payment_provider_error", "we could not reach the payment provider");
    }
    console.error("unhandled error", c.get("requestId"), e);
    return apiError(500, "server_error", "something went wrong");
  });
  return app;
}

const app = createApp();

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runCron(env).then((r) => console.log("cron", JSON.stringify(r))));
  },
} satisfies ExportedHandler<Env>;
