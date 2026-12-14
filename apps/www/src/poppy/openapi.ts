import { MAX_GIFT_NOTE, MAX_QUANTITY, MAX_RECIPIENT_NAME, SCOPES } from "@plantmeatree/shared";
import { echoEnabled } from "../echo.js";
import type { Env } from "../env.js";
import { OFFERED_SCOPES } from "./scopes.js";

type Json = Record<string, unknown>;

/**
 * GET /openapi.json, the description poppy.json lists in `apis` (§7). Its server URL is where Personal Agents send Session
 * headers (§5.2). An operation whose `security` includes `{}` works signed out, in the Session's own cart; the account ones
 * name the scope they need, which the agent asks for at sign-in (§4.7).
 *
 * It is written by hand next to the routes in `src/api`, and a test fails if the two drift apart.
 */
/**
 * `/api/echo`: what the store makes of the request. Works signed out (`{}`) or with a token of any scope (`oauth2: []`),
 * with or without a Session: everything it reads is optional, because explaining what is missing is the point.
 */
function echoPaths(): Json {
  const optional = (name: string, description: string) => ({ name, in: "header", required: false, description, schema: { type: "string" } });
  const parameters = [
    optional("Poppy-Session", "The Session JWT, if any: decoded and verified, but not counted and not used up"),
    optional("Poppy-Version", "Needed for the Session to verify"),
    { name: "path", in: "query", required: false, description: "Classify the request as if it went to this route, such as /mcp or /ucp/checkout-sessions", schema: { type: "string" } },
  ];
  const op = (operationId: string, summary: string) => ({
    operationId,
    summary,
    description:
      "Troubleshooting. `requests` is the Session's count before this call: the echo itself is not counted. Returns the decoded access token and whether it verifies, the decoded Poppy Session and its state, the " +
      "User-Agent, MCP and UCP details, the caller's network, and the channel the store records. Never echoes raw tokens or signatures, and changes nothing.",
    security: [{}, { oauth2: [] }],
    parameters,
    responses: { "200": { description: "The echo document, as JSON" } },
  });
  return {
    get: op("echoRequest", "Show what the store makes of this request"),
    post: op("echoRequestPost", "The same, for a POST (a JSON-RPC body is summarised, not echoed)"),
  };
}

export function openapiDocument(env: Env): Json {
  const header = (name: string) => ({ $ref: `#/components/parameters/${name}` });
  const session = [header("PoppySession"), header("PoppyVersion")];
  const signedOutOrAccount = (scope: string) => [{}, { oauth2: [scope] }];
  const account = (scope: string) => [{ oauth2: [scope] }];
  const body = (schema: Json) => ({ required: true, content: { "application/json": { schema } } });
  const ok = (description: string) => ({ "200": { description }, ...errors });
  const errors = {
    "400": { description: "invalid_session, session_ended, version_unsupported or invalid_request, as a JSON body" },
    "401": {
      description:
        "The request needs a signed-in account (error `sign_in_required`, with the `scope` it needs) or the access token is no good (`invalid_token`, with " +
        "`error_description` saying why: expired, or for another audience). The same JSON is in the body and in WWW-Authenticate",
    },
    "403": { description: "The access token lacks a scope (`insufficient_scope`, naming it), in the body and in WWW-Authenticate" },
  };
  const id = { name: "id", in: "path", required: true, schema: { type: "string" } };

  return {
    openapi: "3.1.0",
    info: {
      title: `${env.BUSINESS_NAME} store API`,
      version: "1.0.0",
      description: "Plant a tree: browse, fill the Session's cart, and start a checkout the person pays on a Stripe page. Every request carries a Poppy-Session header.",
    },
    servers: [{ url: `${env.ORIGIN}/api` }],
    paths: {
      "/products": {
        get: {
          operationId: "listProducts",
          summary: "List the trees, or search them",
          security: [{}],
          parameters: [...session, { name: "q", in: "query", required: false, schema: { type: "string", maxLength: 80 } }],
          responses: ok("The trees, with prices in AUD cents, GST included. Every tree is always available (planted to order), so there is no stock field, and the list is complete in one page"),
        },
      },
      "/products/{slug}": {
        get: {
          operationId: "getProduct",
          summary: "One tree, with its description and growing notes",
          security: [{}],
          parameters: [...session, { name: "slug", in: "path", required: true, schema: { type: "string" } }],
          responses: { ...ok("The tree"), "404": { description: "product_not_found" } },
        },
      },
      "/cart": {
        get: {
          operationId: "getCart",
          summary: "The cart: the Session's when signed out, the account's when signed in",
          security: signedOutOrAccount(SCOPES.cartWrite),
          parameters: session,
          responses: ok("The cart, with totals computed by the server, and `server_time`. `cart.id` is null when there is no open cart, such as just after an order: the order and its checkout carry the `cart_id` they came from"),
        },
      },
      "/cart/items": {
        post: {
          operationId: "addToCart",
          summary: "Put a tree in the cart, optionally as a gift",
          security: signedOutOrAccount(SCOPES.cartWrite),
          parameters: session,
          requestBody: body({
            type: "object",
            required: ["product", "quantity"],
            properties: {
              product: { type: "string", description: "A product id or slug" },
              quantity: { type: "integer", minimum: 1, maximum: MAX_QUANTITY },
              gift_note: { type: "string", maxLength: MAX_GIFT_NOTE },
              recipient_name: { type: "string", maxLength: MAX_RECIPIENT_NAME },
            },
          }),
          responses: { "201": { description: "The cart, the new line's `item_id` and the tree's `product_name`" }, ...errors },
        },
      },
      "/cart/items/{id}": {
        patch: {
          operationId: "updateCartItem",
          summary: "Change the quantity, gift note or recipient of a line",
          security: signedOutOrAccount(SCOPES.cartWrite),
          parameters: [...session, id],
          requestBody: body({
            type: "object",
            minProperties: 1,
            properties: {
              quantity: { type: "integer", minimum: 1, maximum: MAX_QUANTITY },
              gift_note: { type: ["string", "null"], maxLength: MAX_GIFT_NOTE },
              recipient_name: { type: ["string", "null"], maxLength: MAX_RECIPIENT_NAME },
            },
          }),
          responses: { ...ok("The cart and the tree's `product_name`"), "404": { description: "item_not_found" } },
        },
        delete: {
          operationId: "removeCartItem",
          summary: "Take a line out of the cart",
          security: signedOutOrAccount(SCOPES.cartWrite),
          parameters: [...session, id],
          responses: { ...ok("The cart and the tree's `product_name`"), "404": { description: "item_not_found" } },
        },
      },
      "/checkout": {
        post: {
          operationId: "startCheckout",
          summary: "Freeze the cart into a checkout. Nothing is charged: the person pays on the returned Stripe page, in their own browser",
          security: signedOutOrAccount(SCOPES.cartWrite),
          parameters: session,
          requestBody: {
            required: false,
            content: {
              "application/json": {
                schema: { type: "object", properties: { buyer: { type: "object", properties: { name: { type: "string" }, email: { type: "string", format: "email" } } } } },
              },
            },
          },
          responses: {
            "201": { description: "The checkout (with its `cart_id` and `livemode`, always false: payments are test mode), the `cart` frozen into it, and `url`, the payment page to give to the person" },
            "422": { description: "cart_empty" },
            ...errors,
          },
        },
      },
      "/checkout/{id}": {
        get: {
          operationId: "getCheckout",
          summary: "A checkout's status. `order` appears once the person has paid",
          security: signedOutOrAccount(SCOPES.cartWrite),
          parameters: [...session, id],
          responses: { ...ok("The checkout, and the order once paid"), "404": { description: "checkout_not_found" } },
        },
      },
      "/orders": {
        get: {
          operationId: "listOrders",
          summary: "The account's orders, newest first",
          security: account(SCOPES.ordersRead),
          parameters: session,
          responses: ok("Orders, each with `buyer` (the name and email on it, whoever bought), `checkout_id`, `cart_id` and `livemode` (false: test mode). `guest_name` and `guest_email` repeat `buyer` for older readers"),
        },
      },
      "/orders/{id}": {
        get: {
          operationId: "getOrder",
          summary: "One order, with its trees, gift notes and status",
          security: account(SCOPES.ordersRead),
          parameters: [...session, id],
          responses: { ...ok("The order"), "404": { description: "order_not_found" } },
        },
      },
      "/me": {
        get: {
          operationId: "getMe",
          summary: "Who you are: the account's profile when signed in, otherwise that you are a guest and what you may do",
          description:
            "Works signed out. `signed_in` says which; `user` is null for a guest; `scopes` is what this token or Session may do; `server_time` is " +
            "the server's clock (ISO 8601), for ordering calls. The MCP server has the same answer as the `get_me` tool.",
          security: [{}, { oauth2: [] }],
          parameters: session,
          responses: ok("The caller"),
        },
      },
      "/me/history": {
        get: {
          operationId: "getHistory",
          summary: "What was done on the account, by the person or by any agent",
          security: account(SCOPES.historyRead),
          parameters: [
            ...session,
            { name: "channel", in: "query", required: false, schema: { type: "string" } },
            { name: "action", in: "query", required: false, schema: { type: "string" } },
            { name: "limit", in: "query", required: false, schema: { type: "integer", minimum: 1 } },
            { name: "cursor", in: "query", required: false, schema: { type: "string" } },
          ],
          responses: ok("A page of history"),
        },
      },
      // Troubleshooting, while ECHO_ENABLED (src/echo.ts). Listed so a Personal Agent sends its Session headers to it
      ...(echoEnabled(env) ? { "/echo": echoPaths() } : {}),
      "/session": {
        delete: {
          operationId: "endSession",
          summary: "End this Poppy Session. Later requests with its sid get session_ended; start a new Session with a new sid",
          description:
            "Ends the Session only. It does not disconnect the person's account from the agent, sign anyone out or revoke tokens: the agent " +
            "decides whether a new Session uses the same signed-in account again, and the person disconnects an agent on the agent's side.",
          security: [{}],
          parameters: session,
          responses: { "204": { description: "The Session is ended" }, ...errors },
        },
      },
    },
    components: {
      parameters: {
        PoppySession: { name: "Poppy-Session", in: "header", required: true, description: "The Session JWT (Personal Agent Protocol 5.2)", schema: { type: "string" } },
        PoppyVersion: { name: "Poppy-Version", in: "header", required: true, schema: { type: "string", example: "1.0" } },
      },
      securitySchemes: {
        oauth2: {
          type: "oauth2",
          description: "Sign-in through Personal Agent Protocol; the access token is a Bearer token for this API",
          flows: {
            authorizationCode: {
              authorizationUrl: `${env.AUTH_ISSUER}authorize`,
              tokenUrl: `${env.AUTH_ISSUER}oauth/token`,
              scopes: Object.fromEntries(Object.entries(OFFERED_SCOPES).map(([name, s]) => [name, s.description])),
            },
          },
        },
      },
    },
  };
}
