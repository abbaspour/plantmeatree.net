import { type PoppyError, type VerifiedPoppySession, type VerifyPoppyRequestOptions, errorResponse, errors, verifyPoppyRequest } from "@abbaspour/poppy-rs";
import { kvReplay } from "@abbaspour/poppy-rs/cloudflare";
import { agentFromAct, linkPoppySession, type SessionKey, type SessionRecord, type SessionStore } from "@plantmeatree/poppy";
import { linkAlias, mergeCart } from "@plantmeatree/core";
import type { Context, MiddlewareHandler } from "hono";
import { type AppEnv, type Auth, poppyOwnerOf } from "../app-context.js";
import { resourceMetadataUrl, syncAccount } from "../auth.js";
import type { Deps } from "../deps.js";
import { noteDiag } from "../diag.js";
import type { Env } from "../env.js";
import { invalidToken } from "../http.js";
import { record, trackingOf } from "../track.js";
import { agentsFor } from "./agents.js";
import { D1SessionStore } from "./store.js";

/** The Company identifier Session JWTs name as `aud`: the issuer exactly as the protected resource metadata lists it (§3.2). */
export const companyId = (env: Env): string => env.AUTH_ISSUER;

/** What every check of a `Poppy-Session` header shares: the audience and the agents' metadata cache. */
export function poppyOptions(env: Env, deps: Deps): VerifyPoppyRequestOptions {
  return { audience: companyId(env), agents: agentsFor(env, deps) };
}

/** How a verified header's Session is found in the store. */
export const sessionKeyOf = (s: VerifiedPoppySession): SessionKey => ({ clientId: s.clientId, sid: s.sessionId, userId: s.userId });

/** The agent's `client_name`, for display only: it is the agent's own claim. */
export function agentNameOf(metadata: { client_name?: unknown }): string | null {
  const name = metadata.client_name;
  return typeof name === "string" && name !== "" ? name.slice(0, 100) : null;
}

/** §5.3 step 4 as a check: an ended Session, or another agent_id in it, is refused. Recording happens after verification. */
export async function sessionStateOf(store: Pick<SessionStore, "get">, s: VerifiedPoppySession) {
  const r = await store.get(sessionKeyOf(s));
  return r && { ended: r.ended, agentId: r.agent_id };
}

/**
 * §5.3 step 3: the client the access token was issued to, which must be the agent that signs the Session's JWTs. `authenticate`
 * has already validated the token. A guest token (an Auth0 anonymous session) is issued to the website's own client on purpose
 * and is only a cart token, so it isn't compared; nor is a token `authenticate` didn't accept, which grants nothing.
 */
function tokenClientOf(auth: Auth | null): string | null | undefined {
  if (!auth || auth.anonymous) return null;
  return auth.clientId ?? undefined;
}

function newRecord(clientId: string, sid: string, userId: string, agentId: string | null, version = "1.0"): SessionRecord {
  const now = new Date().toISOString();
  return { client_id: clientId, sid, user_id: userId, agent_id: agentId, protocol_version: version, created_at: now, last_seen_at: now, requests: 1, ended: false, account: null, agent_ref: null };
}

/** A refused header: HTTP 400 with Poppy's error (§7), except a token issued to another client, which is the token's fault. */
function refuse(c: Context<AppEnv>, error: PoppyError): Response {
  if (error instanceof errors.PoppyAccessTokenBindingFailed && error.claim === "client_id") {
    noteDiag(c, { session: "header", sessionResult: "verified", clientMatch: false });
    return invalidToken(error.message, resourceMetadataUrl(c.env));
  }
  noteDiag(c, { session: "header", sessionResult: "refused" });
  return errorResponse(error);
}

/**
 * Puts a request in its Poppy Session, if it has one (§5.3). Two ways in:
 *  - a `Poppy-Session` header: verified by `@abbaspour/poppy-rs`, or the request is refused with `invalid_session`,
 *    `session_ended` or `version_unsupported` (HTTP 400, never 401, so a good access token isn't thrown away). A verified
 *    Session is then recorded: its first request starts the record, later ones count;
 *  - an agent's browser after a join: the access token's `act` names the agent and its Session, which is looked up. A Session the
 *    Company has ended, or that belongs to another account, stops the browser too (§6).
 * A request with neither is an ordinary website request and passes through untouched.
 */
export const poppySession: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.set("poppy", null);
  const auth = c.get("auth") ?? null;
  const store = new D1SessionStore(c.env.DB);

  if (c.req.header("poppy-session")) {
    const result = await verifyPoppyRequest(c.req.raw, {
      ...poppyOptions(c.env, c.get("deps")),
      // best effort: KV is eventually consistent
      ...(c.env.CACHE && { replay: kvReplay(c.env.CACHE, { prefix: "poppy-jti:" }) }),
      accessToken: { clientIdOf: () => tokenClientOf(auth) },
      sessions: (s) => sessionStateOf(store, s),
    });
    if (result.state === "rejected") return refuse(c, result.error);
    if (result.state !== "verified") return next(); // an empty header; `decoded` needs mode: "decode"
    const s = result.session;
    noteDiag(c, { session: "header", sessionResult: "verified", metadata: s.agent.provenance, ...(auth && !auth.anonymous && { clientMatch: true }) });
    const key = sessionKeyOf(s);
    await store.touch(newRecord(s.clientId, s.sessionId, s.userId, s.agentId ?? null, s.version.raw));
    c.set("poppy", { key, agentId: s.agentId ?? null, agentName: agentNameOf(s.agent.metadata), owner: poppyOwnerOf(key), browser: false });
    return next();
  }

  const agent = auth ? agentFromAct(auth.actor) : undefined;
  if (auth && agent) {
    const link = await linkPoppySession(store, agent, auth.anonymous ? null : auth.sub);
    noteDiag(c, { session: "browser", link: link.status });
    if (link.status === "ended") return errorResponse(new errors.PoppySessionEnded("the Company ended this Session; the agent starts a new one and joins again"));
    if (link.status === "account_mismatch") return errorResponse(new errors.PoppySessionEnded("this Session is signed in to another account; the agent starts a new one and joins again"));
    if (link.status === "no_record" || link.status === "active") {
      // the browser counts as a request of the Session, and starts the record if the agent used a browser only
      await store.touch(newRecord(link.key.clientId, link.key.sid, link.key.userId, agent.agentId ?? null));
      c.set("poppy", { key: link.key, agentId: agent.agentId ?? null, agentName: null, owner: poppyOwnerOf(link.key), browser: true });
    }
  }
  return next();
};

/**
 * Runs after the request is classified.
 *  - A signed-in request in a Session ties the Session to that account (§5.4); a request for a different account later gets
 *    `session_ended`. The first time, what the Session did while signed out follows the person: its cart merges into theirs,
 *    and its history joins theirs through an alias.
 *  - The first request of an agent's browser in a Session records `browser.joined`, and the first one after it signs in records it
 *    again (a guest join does not use up the signed-in one). Signed out, it goes in the Session's own history (`poppy_user`), which
 *    joins the account's when the Session signs in.
 */
export const poppyAccount: MiddlewareHandler<AppEnv> = async (c, next) => {
  const visit = c.get("poppy");
  const auth = c.get("auth");
  if (!visit) return next();
  const store = new D1SessionStore(c.env.DB);

  if (auth && !auth.anonymous) {
    const bound = await store.bind(visit.key, auth.sub);
    noteDiag(c, { bind: bound.account !== auth.sub ? "other" : bound.first ? "first" : "same" });
    if (bound.account !== auth.sub) return errorResponse(new errors.PoppySessionEnded("this Session is signed in to another account; start a new Session"));
    if (bound.first) {
      await syncAccount(c.env, trackingOf(c), auth);
      const alias = await linkAlias(c.env.DB, "poppy_user", `${visit.key.clientId}#${visit.key.userId}`, auth.sub, "poppy-sign-in");
      // a User ID that already belongs to another account is never re-claimed, and its cart stays where it is
      if (alias !== "taken") await mergeCart(c.env.DB, visit.owner, { type: "user", id: auth.sub });
      if (alias === "created") {
        record(trackingOf(c), { action: "account.linked", resource_type: "user", resource_id: auth.sub, summary: "Signed in through a personal agent; the Session's earlier activity was added to your account" });
      }
    }
  }

  const signedIn = Boolean(auth && !auth.anonymous);
  if (visit.browser && (await store.markBrowserJoined(visit.key, signedIn))) {
    noteDiag(c, { browserJoined: true });
    const name = c.get("cls").agent_name ?? "An AI agent";
    record(trackingOf(c), {
      action: "browser.joined",
      resource_type: "poppy_session",
      resource_id: visit.key.sid,
      summary: signedIn ? `${name} started using a browser for you` : `${name} started using a browser as a guest`,
      ...(!signedIn && { subject: { type: "poppy_user", id: `${visit.key.clientId}#${visit.key.userId}` } }),
    });
  }
  return next();
};
