import { decodeJwt } from "jose";
import type { Provenance } from "@abbaspour/poppy-rs";
import type { Context, MiddlewareHandler } from "hono";
import type { AppEnv } from "./app-context.js";
import { jsonRpcSummary } from "./jsonrpc.js";

/**
 * Troubleshooting for the Store API: what the auth and Session middleware decided for one `/api` request. It is written to the
 * Worker's log (Workers Logs, `make -C apps tail`) and summed up in the `x-pmt-auth` response header, which Logpush keeps, so
 * an edge record says why a request was refused. Nothing here changes how a request is handled.
 *
 * Never logged: a token, a Session JWT, a signature. Only claims that aren't credentials (issuer, audience, client, expiry,
 * whether `act` names a Session) and the Session's own identifiers, which the Session store holds anyway.
 */
export interface Diag {
  /**
   * The Authorization header: `none`; a Bearer token the API accepted (`ok`) or refused (`invalid`); a scheme the API doesn't
   * read (`unsupported_scheme`, e.g. DPoP), which is treated as no token; or a value with no scheme at all (`malformed`).
   */
  token: "none" | "ok" | "invalid" | "unsupported_scheme" | "malformed";
  /** the Poppy Session the request is in: by its header, by an agent's browser token (`act`), or none */
  session: "none" | "header" | "browser";
  /** for a Session header: verified, or refused (the response says why) */
  sessionResult?: "verified" | "refused";
  /** for an agent's browser: how its token's `act` relates to a Session record (`linkPoppySession`) */
  link?: string;
  /** for a Session header with a signed-in token: was the token issued to the agent that signs the Session (§5.3 step 3) */
  clientMatch?: boolean;
  /** tying the Session to the signed-in account (§5.4): the first time, the same account again, or another account */
  bind?: "first" | "same" | "other";
  /** this request recorded the browser's join (`browser.joined`) */
  browserJoined?: boolean;
  /** for a verified Session header: where the agent's keys came from; `stale` means its server was down and a copy was used */
  metadata?: Provenance;
}

/** Records part of the decision. A no-op outside `/api`, where the middleware below didn't run. */
export function noteDiag(c: Context<AppEnv>, patch: Partial<Diag>): void {
  const diag = c.get("diag");
  if (diag) Object.assign(diag, patch);
}

/** The auth scheme, only when it looks like one: a bare value with no scheme may be the token itself, and is never echoed. */
function schemeOf(header: string): string | null {
  return /^([A-Za-z][A-Za-z0-9_-]{0,19}) +\S/.exec(header)?.[1] ?? null;
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

/** `facebook|123` → `facebook`, `anon_poppy@x` → `anon_poppy`: which kind of subject, without naming it. */
function subjectKind(sub: unknown): string | undefined {
  return typeof sub === "string" ? (/^([^|@]{1,40})[|@]/.exec(sub)?.[1] ?? "other") : undefined;
}

/** The claims of the access token that help explain a refusal. Read without verifying: `authenticate` decides that. */
function tokenFacts(authorization: string | undefined, now: number): Record<string, unknown> | undefined {
  const m = authorization ? /^Bearer\s+(.+)$/i.exec(authorization) : null;
  if (!m?.[1]) return undefined;
  try {
    const p = decodeJwt(m[1]);
    const act = typeof p.act === "object" && p.act !== null ? (p.act as Record<string, unknown>) : undefined;
    return {
      iss: p.iss,
      aud: p.aud,
      client_id: str(p.client_id) ?? str(p.azp),
      gty: str(p.gty),
      sub_kind: subjectKind(p.sub),
      anonymous: p.sub_profile === "urn:auth0:anonymous_user" || undefined,
      scope: str(p.scope),
      exp_in: typeof p.exp === "number" ? p.exp - now : undefined,
      act_sub: act ? str(act.sub) : undefined,
      act_poppy_sid: act ? Boolean(str(act.poppy_sid)) : undefined,
    };
  } catch {
    return { decodable: false };
  }
}

/** The Session JWT's claims, read without verifying, so a refused one can be matched with the agent's own logs. */
function sessionFacts(jwt: string | undefined, now: number): Record<string, unknown> | undefined {
  if (!jwt) return undefined;
  try {
    const p = decodeJwt(jwt);
    return {
      iss: p.iss,
      aud: p.aud,
      sid: str(p.sid),
      user_id: str(p.sub),
      agent_id: str(p.agent_id),
      htm: str(p.htm),
      htu: str(p.htu),
      iat_skew: typeof p.iat === "number" ? now - p.iat : undefined,
      // a Session JWT that covers an access token (ath) on a request without one is refused; one that doesn't, while the agent
      // holds a token, means the agent didn't think it had one for this request
      ath: typeof p.ath === "string",
    };
  } catch {
    return { decodable: false };
  }
}

/** The error a refusal carries: RFC 6750 in WWW-Authenticate, or Poppy's and the API's JSON body. */
async function errorOf(res: Response): Promise<{ error?: string; error_description?: string }> {
  const challenge = res.headers.get("www-authenticate");
  if (challenge) {
    const param = (name: string) => new RegExp(`${name}="([^"]*)"`).exec(challenge)?.[1];
    return { error: param("error") ?? (res.status === 401 ? "sign_in_required" : undefined), error_description: param("error_description") };
  }
  if (!res.headers.get("content-type")?.includes("json")) return {};
  try {
    const body = (await res.clone().json()) as { error?: unknown; error_description?: unknown };
    return { error: str(body.error), error_description: str(body.error_description) };
  } catch {
    return {};
  }
}

/** The `x-pmt-auth` value: short, no identifiers, e.g. `token=ok; session=header:verified; client=match; bind=same`. */
export function summary(d: Diag): string {
  const parts = [`token=${d.token}`];
  if (d.session === "header") parts.push(`session=header:${d.sessionResult ?? "unchecked"}`);
  else if (d.session === "browser") parts.push(`session=browser:${d.link ?? "unlinked"}`);
  else parts.push("session=none");
  if (d.clientMatch !== undefined) parts.push(`client=${d.clientMatch ? "match" : "mismatch"}`);
  if (d.bind) parts.push(`bind=${d.bind}`);
  if (d.browserJoined) parts.push("joined=1");
  if (d.metadata?.source === "stale") parts.push("metadata=stale");
  return parts.join("; ");
}

type Surface = "api" | "mcp";

/**
 * Runs first on `/api/*` (the Store API) and `/mcp` (the MCP server). After the request, it sets `x-pmt-auth` and logs one line
 * (`msg` is the surface) when the request was refused, carried a warning, or came with a `Poppy-Session` header (agent traffic
 * is rare enough to log in full). Warnings:
 *  - `authorization_scheme_not_bearer`, `authorization_malformed`: only `Bearer` is read, so the request went on as if it had
 *    no token, and was probably asked to sign in.
 *  - `api_opened_as_page`: a browser navigated to an API URL. The website keeps its sign-in in the page's script, not in a
 *    cookie, so the request has no token, and a joined browser's Session isn't on it.
 *  - `agent_token_without_session_header` (Store API only): an agent's token (its client is a metadata URL) without a
 *    `Poppy-Session` header.
 * The MCP server doesn't verify a `Poppy-Session` header (Sessions aren't used there), so one shows as `session=header:unchecked`,
 * and its line adds the JSON-RPC method, tool and client names (never the arguments).
 */
export function diagnostics(surface: Surface, expectedAudience: (c: Context<AppEnv>) => string): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const diag: Diag = { token: "none", session: surface === "mcp" && c.req.header("poppy-session") ? "header" : "none" };
    const warnings: string[] = [];
    const authorization = c.req.header("authorization");
    let scheme: string | null = null;
    if (authorization) {
      scheme = schemeOf(authorization);
      if (!scheme) {
        diag.token = "malformed";
        warnings.push("authorization_malformed");
      } else if (scheme.toLowerCase() !== "bearer") {
        diag.token = "unsupported_scheme";
        warnings.push("authorization_scheme_not_bearer");
      }
    }
    if (c.req.header("sec-fetch-mode") === "navigate") warnings.push("api_opened_as_page");
    // read before the handler, which consumes the body; the summary has no arguments
    const rpc = surface === "mcp" && c.req.method === "POST" && c.req.header("content-type")?.includes("json") ? await jsonRpcSummary(c.req.raw) : undefined;
    c.set("diag", diag);

    await next();

    const res = c.res;
    try {
      res.headers.set("x-pmt-auth", summary(diag));
    } catch {
      c.res = new Response(res.body, res);
      c.res.headers.set("x-pmt-auth", summary(diag));
    }

    const now = Math.floor(Date.now() / 1000);
    const token = tokenFacts(authorization, now);
    const sessionHeader = c.req.header("poppy-session");
    if (surface === "api" && !sessionHeader && typeof token?.client_id === "string" && token.client_id.startsWith("https://")) {
      warnings.push("agent_token_without_session_header");
    }

    const status = c.res.status;
    // not worth a line: a probe for a route that doesn't exist, and an MCP client asking for the optional GET event stream,
    // which this stateless server answers with 405 as the protocol expects
    const expected = (status === 404 && diag.token === "none" && !sessionHeader) || (surface === "mcp" && c.req.method === "GET" && status === 405);
    if (!(status >= 400 && !expected) && warnings.length === 0 && diag.session === "none") return;

    const poppy = c.get("poppy");
    const cls = c.get("cls");
    const line = {
      msg: surface,
      request_id: c.get("requestId"),
      ray: c.req.header("cf-ray"),
      method: c.req.method,
      path: new URL(c.req.url).pathname,
      status,
      ...(status >= 400 && (await errorOf(c.res))),
      // not "auth": Workers Logs masks the value of a field with that name
      decision: summary(diag),
      warnings: warnings.length ? warnings : undefined,
      // a token for another API is refused here; compare this with token.aud
      expected_aud: expectedAudience(c),
      token: token && { ...token, scheme: scheme ?? undefined },
      authorization_scheme: !token && scheme ? scheme : undefined,
      rpc,
      session: {
        kind: diag.session,
        result: diag.sessionResult,
        link: diag.link,
        client_match: diag.clientMatch,
        bind: diag.bind,
        browser_joined: diag.browserJoined,
        metadata: diag.metadata && { source: diag.metadata.source, age_s: Math.round(diag.metadata.age / 1000), reason: diag.metadata.reason },
        key: poppy ? { client_id: poppy.key.clientId, sid: poppy.key.sid, user_id: poppy.key.userId } : undefined,
        header: sessionFacts(sessionHeader, now),
        poppy_version: c.req.header("poppy-version"),
      },
      channel: cls?.channel,
      agent_id: cls?.agent_id,
      fetch: { mode: c.req.header("sec-fetch-mode"), dest: c.req.header("sec-fetch-dest"), site: c.req.header("sec-fetch-site") },
      ua: c.req.header("user-agent")?.slice(0, 160),
    };
    if (status >= 400 || warnings.length) console.warn(line);
    else console.log(line);
  };
}

/** The Store API's: its audience is API_AUDIENCE. The MCP server's is made in mcp/index.ts with its own audience. */
export const apiDiagnostics = diagnostics("api", (c) => c.env.API_AUDIENCE);
