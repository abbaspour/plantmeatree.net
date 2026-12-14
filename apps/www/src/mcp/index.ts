import { createMcpHandler } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import type { AppEnv } from "../app-context.js";
import { mcpAudiences, readBearer } from "../auth.js";
import { diagnostics, noteDiag } from "../diag.js";
import { invalidToken } from "../http.js";
import { McpContext } from "./context.js";
import { gateAccountTools } from "./gate.js";
import { buildMcpServer } from "./server.js";
import { StoreApi } from "./store-api.js";
import { mcpMetadataUrl } from "./tools.js";

export const mcp = new Hono<AppEnv>();

// The log line and x-pmt-auth (src/diag.ts) for each MCP request, as for the Store API
mcp.use("*", diagnostics("mcp", (c) => mcpAudiences(c.env).join(" ")));

// Chat hosts and inspectors may call from a browser. The API uses bearer tokens, not cookies, so any origin is fine.
mcp.use(
  "*",
  cors({
    origin: "*",
    allowHeaders: ["authorization", "content-type", "mcp-protocol-version", "mcp-session-id", "last-event-id", "accept"],
    allowMethods: ["GET", "POST", "DELETE", "OPTIONS"],
    exposeHeaders: ["www-authenticate", "mcp-session-id", "x-pmt-auth", "x-request-id"],
    maxAge: 86400,
  }),
);

/**
 * The Streamable HTTP endpoint, stateless: every request stands alone, which is what a Worker wants. It checks the token (for
 * itself or for the Store API) and answers the MCP protocol; every tool is a call to the Store API, made as the same person.
 */
mcp.all("/", async (c) => {
  const metadata = mcpMetadataUrl(c.env.ORIGIN);
  const bearer = await readBearer(c.env, c.get("deps"), c.req.header("authorization"), mcpAudiences(c.env));
  // A token that is present but bad is a 401 straight away, so the host refreshes it rather than carrying on as a guest
  if (bearer.kind === "invalid") {
    noteDiag(c, { token: "invalid" });
    return invalidToken(bearer.why, metadata);
  }
  const auth = bearer.kind === "ok" ? bearer.auth : null;
  if (auth) noteDiag(c, { token: "ok" });

  const refused = await gateAccountTools(c.req.raw, auth, metadata);
  if (refused) return refused;

  const caller = bearer.kind === "ok" ? { auth: bearer.auth, raw: bearer.token, forStore: bearer.aud.includes(c.env.API_AUDIENCE), exp: bearer.exp } : null;
  const store = new StoreApi(c.env, c.get("deps"), c.get("dispatch"), caller, {
    requestId: c.get("requestId"),
    userAgent: c.req.header("user-agent") ?? null,
    ip: c.req.header("cf-connecting-ip") ?? null,
  });
  const ctx = new McpContext(c.env, c.get("deps"), auth, store, { requestId: c.get("requestId"), request: c.req.raw });
  return createMcpHandler(() => buildMcpServer(ctx)).fetch(c.req.raw);
});
