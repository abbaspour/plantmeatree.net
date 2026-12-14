import { classify, isAnonymous, type Facts, type TokenClaims } from "@plantmeatree/channel";
import { SCOPES } from "@plantmeatree/shared";
import { claimGuestOrdersByEmail, ensureUser, linkAlias, mergeCart } from "@plantmeatree/core";
import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { MiddlewareHandler } from "hono";
import { type Auth, type AppEnv, CLAIM } from "./app-context.js";
import type { Deps } from "./deps.js";
import { noteDiag } from "./diag.js";
import type { Env } from "./env.js";
import { internalCallOf } from "./internal-call.js";
import { insufficientScope, invalidToken, signInRequired } from "./http.js";
import { type Tracking, record, trackingOf } from "./track.js";

const jwksByIssuer = new Map<string, JWTVerifyGetKey>();

function issuerJwks(env: Env): JWTVerifyGetKey {
  let jwks = jwksByIssuer.get(env.AUTH_ISSUER);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(".well-known/jwks.json", env.AUTH_ISSUER));
    jwksByIssuer.set(env.AUTH_ISSUER, jwks);
  }
  return jwks;
}

export const resourceMetadataUrl = (env: Env): string => `${env.ORIGIN}/.well-known/oauth-protected-resource`;

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

export const mcpAudience = (env: Env): string => env.MCP_AUDIENCE ?? `${env.ORIGIN}/mcp`;

/**
 * What the MCP server accepts: tokens for itself, which MCP clients ask for (RFC 8707 `resource` is the URL they connected to),
 * and tokens for the Store API. The MCP server is a shim over the Store API: it exchanges a token for itself for a Store API
 * token on the person's behalf (src/mcp/obo.ts), and passes a Store API token on as it is, so an agent holding only that one
 * (a Poppy agent) needn't fetch a second. Anything else is refused. The Store API itself takes its own audience only.
 */
export const mcpAudiences = (env: Env): string[] => [mcpAudience(env), env.API_AUDIENCE];

export type BearerResult =
  | { kind: "none" }
  /** `token` is the token itself; `aud` every audience it names; `exp` its expiry (unix seconds), for whoever exchanges it */
  | { kind: "ok"; auth: Auth; token: string; aud: string[]; exp: number | null }
  /** a client-credentials token: an application (a UCP platform doing guest checkout), with no person behind it */
  | { kind: "client"; clientId: string; scopes: string[] }
  | { kind: "invalid"; why: string };

/** Auth0 marks client-credentials tokens with `gty`, and their subject is `<client_id>@clients`. */
const isClientToken = (payload: Record<string, unknown>): boolean =>
  payload.gty === "client-credentials" || (typeof payload.sub === "string" && payload.sub.endsWith("@clients"));

/**
 * Checks an `Authorization` header for a token meant for `audience`. No header is fine (public routes); a bad
 * token is reported as invalid, so a client with a stale token refreshes instead of being treated as a guest.
 * The Store API and the MCP server share this: they differ only in the audience they accept.
 *
 * A client-credentials token never stands for a person, so it must not become an account (its `sub` is the client).
 * Only callers that pass `clientTokens` (UCP guest checkout) get it back, as `client`; everyone else sees it as invalid.
 */
export async function readBearer(
  env: Env,
  deps: Deps,
  header: string | null | undefined,
  audience: string | string[],
  opts: { clientTokens?: boolean } = {},
): Promise<BearerResult> {
  const m = header ? /^Bearer\s+(.+)$/i.exec(header) : null;
  if (!m?.[1]) return { kind: "none" };
  try {
    const { payload } = await jwtVerify(m[1], deps.jwks ?? issuerJwks(env), {
      issuer: env.AUTH_ISSUER,
      audience,
      algorithms: ["RS256"],
    });
    if (typeof payload.sub !== "string" || payload.sub === "") return { kind: "invalid", why: "the access token names no account" };
    const scopes = typeof payload.scope === "string" ? payload.scope.split(" ").filter(Boolean) : [];
    if (isClientToken(payload)) {
      if (!opts.clientTokens) return { kind: "invalid", why: "the access token is an application's, not a person's" };
      return { kind: "client", clientId: str(payload.azp) ?? str(payload.client_id) ?? payload.sub.replace(/@clients$/, ""), scopes };
    }
    const claims: TokenClaims = {
      sub: payload.sub,
      client_id: str(payload.client_id) ?? undefined,
      azp: str(payload.azp) ?? undefined,
      sub_profile: str(payload.sub_profile) ?? undefined,
      act: typeof payload.act === "object" && payload.act !== null ? (payload.act as TokenClaims["act"]) : undefined,
    };
    return {
      kind: "ok",
      auth: {
        sub: payload.sub,
        scopes,
        clientId: claims.client_id ?? claims.azp ?? null,
        anonymous: isAnonymous(claims),
        anonSub: str(payload[CLAIM.anonSub]),
        guestSub: null,
        email: str(payload[CLAIM.email]),
        emailVerified: payload[CLAIM.emailVerified] === true,
        name: str(payload[CLAIM.name]),
        actor: claims.act ?? null,
      },
      token: m[1],
      aud: ([] as unknown[]).concat(payload.aud ?? []).map(String),
      exp: typeof payload.exp === "number" ? payload.exp : null,
    };
  } catch (e) {
    return { kind: "invalid", why: whyInvalid(e, audience) };
  }
}

/**
 * Says what was wrong with a token, so a client knows whether to refresh, ask for another resource, or sign in again. The
 * Store API and the MCP server are separate resources with separate audiences (RFC 8707): the Store API refuses a token for the
 * MCP server, and a client that holds only that one needs to ask Auth0 for a token for this audience.
 */
function whyInvalid(e: unknown, audience: string | string[]): string {
  if (e instanceof errors.JWTExpired) return "the access token has expired";
  if (e instanceof errors.JWTClaimValidationFailed && e.claim === "aud") {
    const [own, ...also] = [audience].flat();
    return (
      `the access token is for another resource: this one takes tokens whose audience is ${own}${also.length ? ` (or ${also.join(" or ")})` : ""}, ` +
      `so ask the authorization server for a token with resource=${own}`
    );
  }
  if (e instanceof errors.JWTClaimValidationFailed && e.claim === "iss") return "the access token was issued by another authorization server";
  return "the access token isn't valid";
}

/** A guest's Store API token, sent beside a signed-in person's own: what they did as that guest becomes theirs. */
export const GUEST_TOKEN_HEADER = "guest-token";

/**
 * Reads the bearer token for the Store API. A signed-in person may also send `Guest-Token`: an anonymous-session token for this
 * API from before they signed in (an MCP chat's cart_token). It is checked like any token; a good one names the guest whose cart
 * and history the account sync takes over. A bad one is ignored: it mustn't stop the person's own request.
 */
export const authenticate: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.set("auth", null);
  const r = await readBearer(c.env, c.get("deps"), c.req.header("authorization"), c.env.API_AUDIENCE);
  if (r.kind === "invalid") {
    noteDiag(c, { token: "invalid" });
    return invalidToken(r.why, resourceMetadataUrl(c.env));
  }
  if (r.kind === "ok") {
    noteDiag(c, { token: "ok" });
    const guest = c.req.header(GUEST_TOKEN_HEADER);
    if (guest && !r.auth.anonymous) {
      const g = await readBearer(c.env, c.get("deps"), `Bearer ${guest}`, c.env.API_AUDIENCE);
      if (g.kind === "ok" && g.auth.anonymous) r.auth.guestSub = g.auth.sub;
    }
    c.set("auth", r.auth);
  }
  await next();
};

/**
 * How a request that came through the MCP server reads to the history log. An exchanged token's `act` names the MCP server's
 * client, then the client the person used (ChatGPT, Claude): that one is the agent. A guest token the MCP server started names its
 * own client, which says nothing about the assistant, so the User-Agent does. A Store API token passed on as it is names its agent
 * itself. Exchanged tokens count as MCP wherever they turn up; everything else only when the MCP server made the request.
 */
function mcpFacts(env: Env, req: Request, auth: Auth | null): { clientId: string | undefined; clientName: string | undefined } | null {
  const via = internalCallOf(req);
  const actor = auth?.actor;
  const exchanged = Boolean(env.MCP_OBO_CLIENT_ID && actor && actor.sub === env.MCP_OBO_CLIENT_ID);
  if (!via && !exchanged) return null;
  const inner = exchanged && typeof actor!.act === "object" && actor!.act !== null ? str((actor!.act as Record<string, unknown>).sub) : null;
  const ownGuest = Boolean(env.MCP_GUEST_CLIENT_ID && auth?.clientId === env.MCP_GUEST_CLIENT_ID);
  return {
    clientId: exchanged ? (inner ?? undefined) : ownGuest ? undefined : (auth?.clientId ?? undefined),
    clientName: via?.clientName ?? undefined,
  };
}

/** Works out the channel from the shape of the request. Header claims stay unverified until a verifier upgrades them. */
export const classifyRequest: MiddlewareHandler<AppEnv> = async (c, next) => {
  const auth = c.get("auth");
  const poppy = c.get("poppy");
  const mcp = mcpFacts(c.env, c.req.raw, auth);
  const facts: Facts = {
    path: new URL(c.req.url).pathname,
    claims: auth
      ? {
          sub: auth.sub,
          client_id: mcp ? mcp.clientId : (auth.clientId ?? undefined),
          sub_profile: auth.anonymous ? "urn:auth0:anonymous_user" : undefined,
          // an exchanged token's `act` is the MCP server, not an agent driving a browser
          act: mcp ? undefined : ((auth.actor as TokenClaims["act"]) ?? undefined),
        }
      : undefined,
    mcp: mcp ? { clientName: mcp.clientName } : undefined,
    // A Poppy Session header is verified (or the request refused) before this runs. An agent's browser is recognised from the
    // token's `act` below. UCP and Web Bot Auth requests are still only claimed here.
    poppy: poppy && !poppy.browser ? { verified: true, clientId: poppy.key.clientId, agentName: poppy.agentName ?? undefined, userId: poppy.key.userId } : undefined,
    ucp: c.req.header("ucp-agent") ? { verified: false } : undefined,
    webBotAuth: c.req.header("signature-agent") ? { verified: false, agent: c.req.header("signature-agent") } : undefined,
  };
  c.set("cls", classify(facts));
  await next();
};

const GUEST_SCOPES = new Set<string>([SCOPES.cartWrite]);

/**
 * Guards a route: a token with every listed scope. Runs the account sync for real users, so the first
 * authenticated request creates the user, claims their earlier guest history and merges their guest cart.
 */
export function requireScopes(...scopes: string[]): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const auth = c.get("auth");
    // A signed-out Poppy Session may do what an anonymous website guest may: use its cart (§7)
    if (!auth && c.get("poppy") && scopes.every((s) => GUEST_SCOPES.has(s))) return next();
    if (!auth) return signInRequired(scopes, resourceMetadataUrl(c.env));
    if (!scopes.every((s) => auth.scopes.includes(s))) return insufficientScope(scopes, resourceMetadataUrl(c.env));
    if (!auth.anonymous) await syncAccount(c.env, trackingOf(c), auth);
    await next();
  };
}

/**
 * For a route that answers everyone: a real account is synced (as `requireScopes` does), and a guest or a caller with no token
 * goes through untouched.
 */
export const syncSignedIn: MiddlewareHandler<AppEnv> = async (c, next) => {
  const auth = c.get("auth");
  if (auth && !auth.anonymous) await syncAccount(c.env, trackingOf(c), auth);
  await next();
};

/** Real accounts only: guests have no account to sync. The scopes are named in the challenge, so an agent knows what to ask for. */
export function requireAccount(...scopes: string[]): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const auth = c.get("auth");
    if (!auth || auth.anonymous) return signInRequired(scopes, resourceMetadataUrl(c.env));
    await next();
  };
}

export async function syncAccount(env: Env, t: Tracking, auth: Auth): Promise<void> {
  const db = env.DB;
  await ensureUser(db, { sub: auth.sub, email: auth.email ?? undefined, email_verified: auth.emailVerified, name: auth.name ?? undefined });

  if (auth.emailVerified && auth.email) {
    const claimed = await claimGuestOrdersByEmail(db, auth.sub, auth.email);
    if (claimed > 0) await linkAlias(db, "email", auth.email.toLowerCase(), auth.sub, "verified-email");
  }

  // The login carried an anonymous session over (`anonSub`), or the request brought a guest token along (`guestSub`): that
  // guest's history and cart now belong to this account. Only the first account to claim a guest gets it.
  for (const [anon, source] of [
    [auth.anonSub, "auth0-anonymous-session"],
    [auth.guestSub, "guest-token"],
  ] as const) {
    if (!anon) continue;
    const result = await linkAlias(db, "auth0_anon", anon, auth.sub, source);
    if (result !== "taken") await mergeCart(db, { type: "anon", id: anon }, { type: "user", id: auth.sub });
    if (result === "created") {
      record(t, { action: "account.linked", resource_type: "user", resource_id: auth.sub, summary: "Signed in; earlier guest activity added to your account" });
    }
  }
}
