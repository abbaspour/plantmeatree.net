import { classify, type Facts } from "@plantmeatree/channel";
import { verifyPoppyRequest } from "@abbaspour/poppy-rs";
import type { SessionRecord } from "@plantmeatree/poppy";
import { decodeJwt, decodeProtectedHeader } from "jose";
import { mcpAudience, readBearer } from "./auth.js";
import { jsonRpcSummary } from "./jsonrpc.js";
import type { Deps } from "./deps.js";
import type { Env } from "./env.js";
import { agentNameOf, poppyOptions, sessionKeyOf } from "./poppy/session.js";
import { D1SessionStore } from "./poppy/store.js";
import { parseUcpAgent } from "./ucp/platform.js";

/**
 * Echo: tells the caller what the store makes of their request, for troubleshooting Poppy, MCP and UCP clients. One
 * document, offered where each kind of client looks for operations:
 *   - Poppy and plain HTTP: `GET`/`POST /api/echo`, operation `echoRequest` in /openapi.json (Poppy agents only send their
 *     Session headers to listed operations);
 *   - MCP: the `echo` tool;
 *   - UCP: `GET /ucp/echo`, capability `net.plantmeatree.www.diagnostics.echo` in /.well-known/ucp.
 * None needs a scope or an account.
 *
 * - It shows only what the caller sent, decoded. Raw tokens and signatures are never echoed.
 * - It changes nothing: the Poppy Session is checked against a read-only store and without the replay check, so the
 *   Session JWT isn't used up, and nothing goes into the history log.
 * - `ECHO_ENABLED` switches all three on ("true"); otherwise the routes are 404s and the tool and capability aren't
 *   offered. Turn it off before launch.
 * - `?path=/ucp/...` (or `/mcp`, `/api/...`) classifies an /api/echo request as if it had been sent there.
 * - The document is also written to the Worker's log with console.log, pretty-printed, for `wrangler tail`.
 */
export const echoEnabled = (env: Env): boolean => env.ECHO_ENABLED === "true";

export const ECHO_CAPABILITY = "net.plantmeatree.www.diagnostics.echo";

/** What a channel already knows about the request, which the headers alone can't say. */
export interface EchoContext {
  /** the route this answered, for the classification (defaults to the request's own path) */
  path?: string;
  /** MCP: the JSON-RPC call, when the body was already read by the MCP server */
  jsonrpc?: Record<string, unknown>;
  /** UCP: what the UCP middleware established: the signature checked out, and the negotiated version and capabilities */
  ucp?: { verified: boolean; version: string; capabilities: string[] };
}

export async function echoDocument(env: Env, deps: Deps, req: Request, requestId: string, ctx: EchoContext = {}) {
  const header = (n: string) => req.headers.get(n);
  const now = Math.floor(Date.now() / 1000);

  const accessToken = await describeAccessToken(env, deps, req, now);
  const poppySession = await describePoppySession(env, deps, req);
  const mcp = await describeMcp(req, ctx.jsonrpc);
  const ucpRequest = describeUcp(req);
  const ucp = ucpRequest && ctx.ucp ? { ...ucpRequest, signature_verified: ctx.ucp.verified, negotiated: { version: ctx.ucp.version, capabilities: ctx.ucp.capabilities }, note: undefined } : ucpRequest;

  const path = ctx.path ?? new URL(req.url).pathname;
  const facts: Facts = {
    path,
    claims: accessToken?.verification.valid ? accessToken.claimsForClassify : undefined,
    poppy: poppySession?.verification.valid
      ? { verified: true, clientId: poppySession.verification.client_id, agentName: poppySession.verification.agent_name ?? undefined, userId: poppySession.verification.user_id }
      : undefined,
    ucp: header("ucp-agent") ? { verified: ctx.ucp?.verified ?? false, profileUrl: ucpRequest?.profile_url ?? undefined } : undefined,
    webBotAuth: header("signature-agent") ? { verified: false, agent: header("signature-agent") ?? undefined } : undefined,
    mcp: path.startsWith("/mcp") ? { clientName: (mcp?.jsonrpc as { client_name?: string } | null)?.client_name ?? header("user-agent") ?? undefined } : undefined,
  };

  return {
    request: {
      method: req.method,
      url: req.url,
      ray_id: header("cf-ray"),
      request_id: requestId,
    },
    time: { server: new Date(now * 1000).toISOString(), epoch: now },
    user_agent: {
      value: header("user-agent"),
      client_hints: pick(req.headers, ["sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform"]),
    },
    network: describeNetwork(req),
    access_token: accessToken ? withoutInternal(accessToken) : null,
    poppy_session: poppySession,
    mcp,
    ucp,
    // What the store would record in the history log for this request
    classification: { as_path: path, ...classify(facts) },
  };
}

export type EchoDocument = Awaited<ReturnType<typeof echoDocument>>;

/**
 * The document as text, pretty-printed, and the same text in the Worker's log, for `make -C apps tail` (and Workers
 * Logs). It holds no raw token or signature, but it does hold decoded claims (sub, email): another reason to switch echo
 * off at launch.
 */
export function logEcho(doc: EchoDocument): string {
  const text = JSON.stringify(doc, null, 2);
  console.log(text);
  return text;
}

export function echoResponse(doc: EchoDocument, headers: Record<string, string> = {}): Response {
  return new Response(logEcho(doc), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex", ...headers },
  });
}

/** The UCP capability's description, at its `spec` URL. */
export function echoCapabilitySpec(env: Env): string {
  return `# ${ECHO_CAPABILITY}

A diagnostic capability of ${env.ORIGIN}. It is for troubleshooting a platform's integration, not for shopping.

\`GET ${env.ORIGIN}/ucp/echo\` answers with a JSON document describing the request as the business received it: the
decoded access token and whether it verifies, the parsed \`UCP-Agent\`, whether the RFC 9421 signature verified, the
negotiated version and capabilities, the client's network, and the channel the business records. Raw tokens and signatures
are never echoed. It needs no scope and no linked account, and it changes nothing.

The platform doesn't need to declare this capability: the business answers it whatever the intersection.
`;
}

/** The UCP capability's schema, at its `schema` URL (on www, the host its name starts with). */
export function echoCapabilitySchema(env: Env) {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: `${env.ORIGIN}/ucp/capabilities/echo/schema.json`,
    title: ECHO_CAPABILITY,
    description: "The echo document returned by GET /ucp/echo.",
    type: "object",
    required: ["request", "time", "network", "classification"],
    properties: {
      request: { type: "object" },
      time: { type: "object" },
      user_agent: { type: "object" },
      network: { type: "object" },
      access_token: { type: ["object", "null"] },
      poppy_session: { type: ["object", "null"] },
      mcp: { type: ["object", "null"] },
      ucp: { type: ["object", "null"] },
      classification: { type: "object" },
    },
  };
}

// ---- Access token ---------------------------------------------------------------------------------------------------

async function describeAccessToken(env: Env, deps: Deps, req: Request, now: number) {
  const authz = req.headers.get("authorization");
  if (!authz) return null;
  const m = /^Bearer\s+(.+)$/i.exec(authz);
  if (!m?.[1]) return { scheme: authz.split(/\s/)[0] ?? "", error: "not a Bearer token", verification: { valid: false } as Verification, claimsForClassify: undefined };

  let header: Record<string, unknown> | null = null;
  let payload: Record<string, unknown> | null = null;
  try {
    header = decodeProtectedHeader(m[1]) as Record<string, unknown>;
    payload = decodeJwt(m[1]) as Record<string, unknown>;
  } catch {
    return { scheme: "Bearer", error: "not a JWT (opaque, or malformed)", verification: { valid: false } as Verification, claimsForClassify: undefined };
  }

  // Check it against the API it says it's for: the Store API (REST, UCP, Poppy) or the MCP server
  const auds = ([] as unknown[]).concat(payload.aud ?? []).map(String);
  const api = auds.includes(mcpAudience(env)) ? "mcp" : "store";
  const audience = api === "mcp" ? mcpAudience(env) : env.API_AUDIENCE;
  const r = await readBearer(env, deps, authz, audience, { clientTokens: true });
  const verification: Verification =
    r.kind === "ok"
      ? { valid: true, api, audience, kind: r.auth.anonymous ? "anonymous_user" : "user" }
      : r.kind === "client"
        ? { valid: true, api, audience, kind: "client_credentials" }
        : { valid: false, api, audience, error: r.kind === "invalid" ? r.why : "no token" };

  const exp = typeof payload.exp === "number" ? payload.exp : null;
  const iat = typeof payload.iat === "number" ? payload.iat : null;
  return {
    scheme: "Bearer",
    header,
    payload,
    verification,
    timing: {
      expires_in_seconds: exp === null ? null : exp - now,
      issued_seconds_ago: iat === null ? null : now - iat,
      expected_issuer: env.AUTH_ISSUER,
    },
    claimsForClassify:
      r.kind === "ok"
        ? { sub: r.auth.sub, client_id: r.auth.clientId ?? undefined, sub_profile: typeof payload.sub_profile === "string" ? payload.sub_profile : undefined, act: r.auth.actor ?? undefined }
        : undefined,
  };
}

type Verification = { valid: boolean; api?: string; audience?: string; kind?: string; error?: string };

/** The classification input stays internal; the caller sees the decoded token and its verification. */
function withoutInternal<T extends { claimsForClassify?: unknown }>(o: T): Omit<T, "claimsForClassify"> {
  const { claimsForClassify: _drop, ...rest } = o;
  return rest;
}

// ---- Poppy Session --------------------------------------------------------------------------------------------------

async function describePoppySession(env: Env, deps: Deps, req: Request) {
  const jwt = req.headers.get("poppy-session");
  if (!jwt) return null;

  const decoded = decodeJws(jwt);
  const dlg = typeof decoded.header?.poppy_dlg === "string" ? decodeJws(decoded.header.poppy_dlg) : null;
  // The Session is looked up, never recorded, and there is no replay check: the echo doesn't count as a request of the Session,
  // and doesn't use up the Session JWT's jti.
  const store = new D1SessionStore(env.DB);
  let record: SessionRecord | null = null;
  const result = await verifyPoppyRequest(req, {
    ...poppyOptions(env, deps),
    sessions: async (s) => {
      record = await store.get(sessionKeyOf(s));
      return record && { ended: record.ended, agentId: record.agent_id };
    },
  });

  let verification: { valid: boolean; client_id?: string; user_id?: string; sid?: string; agent_id?: string | null; agent_name?: string | null; metadata?: unknown; error?: unknown };
  let session: Record<string, unknown> | null = null;
  if (result.state === "verified") {
    const s = result.session;
    const r = record as SessionRecord | null;
    verification = { valid: true, client_id: s.clientId, user_id: s.userId, sid: s.sessionId, agent_id: s.agentId ?? null, agent_name: agentNameOf(s.agent.metadata), metadata: s.agent.provenance };
    session = r
      ? { exists: true, ended: r.ended, bound_to_account: r.account !== null, requests: r.requests, created_at: r.created_at, last_seen_at: r.last_seen_at, protocol_version: r.protocol_version }
      : { exists: false, note: "no record yet: the first real request starts the Session" };
  } else {
    verification = { valid: false, error: result.state === "rejected" ? { error: result.error.error, error_description: result.error.message } : { error: "invalid_session" } };
  }

  return {
    version: req.headers.get("poppy-version") ?? null,
    extensions: req.headers.get("poppy-extensions") ?? null,
    header: decoded.header ? { ...decoded.header, poppy_dlg: dlg ? { header: dlg.header, payload: dlg.payload } : decoded.header.poppy_dlg } : null,
    payload: decoded.payload,
    decode_error: decoded.error,
    verification,
    session,
    replay_check: "skipped by /echo",
  };
}

function decodeJws(jwt: string): { header: Record<string, unknown> | null; payload: Record<string, unknown> | null; error?: string } {
  try {
    return { header: decodeProtectedHeader(jwt) as Record<string, unknown>, payload: decodeJwt(jwt) as Record<string, unknown> };
  } catch {
    return { header: null, payload: null, error: "not a JWT" };
  }
}

// ---- MCP ------------------------------------------------------------------------------------------------------------

async function describeMcp(req: Request, known?: Record<string, unknown>) {
  const h = pick(req.headers, ["mcp-session-id", "mcp-protocol-version", "last-event-id"]);
  const jsonrpc = known ?? (req.method === "POST" && (req.headers.get("content-type") ?? "").includes("json") ? await jsonRpcSummary(req) : null);
  if (Object.keys(h).length === 0 && !jsonrpc) return null;
  return { ...h, accept: req.headers.get("accept"), jsonrpc };
}

// ---- UCP ------------------------------------------------------------------------------------------------------------

function describeUcp(req: Request) {
  const agent = req.headers.get("ucp-agent");
  const sigInput = req.headers.get("signature-input");
  const sigAgent = req.headers.get("signature-agent");
  if (!agent && !sigInput && !sigAgent) return null;
  let profileUrl: string | null = null;
  let profileError: string | null = null;
  if (agent) {
    try {
      profileUrl = parseUcpAgent(agent);
    } catch (e) {
      profileError = e instanceof Error ? e.message : String(e);
    }
  }
  return {
    ucp_agent: agent,
    profile_url: profileUrl,
    profile_error: profileError,
    // signature-input names the covered components and the key; the signature itself isn't echoed
    signature_input: sigInput,
    signature_present: req.headers.has("signature"),
    signature_agent: sigAgent,
    content_digest_present: req.headers.has("content-digest"),
    idempotency_key: req.headers.get("idempotency-key"),
    request_id: req.headers.get("request-id"),
    note: "the signature isn't verified here (that needs the platform's profile); a signed request to /ucp/* is",
  };
}

// ---- Network --------------------------------------------------------------------------------------------------------

function describeNetwork(req: Request) {
  const ip = req.headers.get("cf-connecting-ip");
  const cf = (req as Request & { cf?: Record<string, unknown> }).cf ?? {};
  const v4 = ip ? ipv4ToInt(ip) : null;
  const v6 = ip && v4 === null ? expandIpv6(ip) : null;
  return {
    ip,
    ip_version: v4 !== null ? 4 : v6 ? 6 : null,
    network: v4 !== null ? `${intToIpv4(v4 & 0xffffff00)}/24` : v6 ? `${compressIpv6(v6.slice(0, 4).concat([0, 0, 0, 0]))}/64` : null,
    cloudflare: pickObj(cf, ["colo", "country", "region", "city", "asn", "asOrganization", "httpProtocol", "tlsVersion", "tlsCipher", "clientTcpRtt", "verifiedBotCategory"]),
  };
}

function ipv4ToInt(ip: string): number | null {
  const p = ip.split(".");
  if (p.length !== 4 || p.some((x) => !/^\d{1,3}$/.test(x) || Number(x) > 255)) return null;
  return p.reduce((n, x) => n * 256 + Number(x), 0);
}

const intToIpv4 = (n: number): string => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join(".");

/** Eight 16-bit groups, or null if it isn't an IPv6 address. */
function expandIpv6(ip: string): number[] | null {
  if (!ip.includes(":")) return null;
  const [head, tail, extra] = ip.toLowerCase().split("::");
  if (extra !== undefined) return null;
  const parse = (s: string | undefined) => (s ? s.split(":").map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN)) : []);
  const h = parse(head);
  const t = parse(tail);
  const fill = tail === undefined ? 0 : 8 - h.length - t.length;
  const groups = [...h, ...Array<number>(Math.max(0, fill)).fill(0), ...t];
  return groups.length === 8 && groups.every((g) => Number.isFinite(g)) ? groups : null;
}

function compressIpv6(groups: number[]): string {
  const hex = groups.map((g) => g.toString(16));
  // the longest run of zero groups becomes "::"
  let best = [-1, 0];
  for (let i = 0; i < 8; ) {
    if (groups[i] !== 0) {
      i++;
      continue;
    }
    let j = i;
    while (j < 8 && groups[j] === 0) j++;
    if (j - i > best[1]! && j - i > 1) best = [i, j - i];
    i = j;
  }
  if (best[0]! < 0) return hex.join(":");
  return `${hex.slice(0, best[0]).join(":")}::${hex.slice(best[0]! + best[1]!).join(":")}`;
}

// ---- helpers --------------------------------------------------------------------------------------------------------

function pick(headers: Headers, names: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const n of names) {
    const v = headers.get(n);
    if (v !== null) out[n] = v;
  }
  return out;
}

function pickObj(o: Record<string, unknown>, names: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const n of names) if (o[n] !== undefined) out[n] = o[n];
  return out;
}
