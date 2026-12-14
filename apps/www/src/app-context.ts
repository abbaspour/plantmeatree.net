import type { Classification } from "@plantmeatree/channel";
import type { SessionKey } from "@plantmeatree/poppy";
import type { CartOwner } from "@plantmeatree/shared";
import type { Deps } from "./deps.js";
import type { Diag } from "./diag.js";
import type { Env } from "./env.js";
import type { Dispatch } from "./internal-call.js";

/** A validated access token. */
export interface Auth {
  sub: string;
  scopes: string[];
  clientId: string | null;
  /** an Auth0 anonymous session: a guest with no account */
  anonymous: boolean;
  /** the anonymous session this login carried over, from the `link-anonymous` Action */
  anonSub: string | null;
  /**
   * a guest token from before this person signed in, sent beside theirs in `Guest-Token` (an MCP chat that shopped as a guest,
   * then signed in): its cart and history join the account, as the `anonSub` one's do. Set only for a real account.
   */
  guestSub: string | null;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  /** present when an agent drives the browser */
  actor: Record<string, unknown> | null;
}

/** A request made inside a Poppy Session: a verified Session header, or an agent's browser after a join. */
export interface PoppyVisit {
  key: SessionKey;
  agentId: string | null;
  /** the agent's own name for itself (display only) */
  agentName: string | null;
  /** the cart a signed-out Session works on: it belongs to the Session, not to anyone's account */
  owner: CartOwner;
  /** true when the agent drives a browser (the request has no Session header, only a token that names the agent) */
  browser: boolean;
}

export type AppEnv = {
  Bindings: Env;
  Variables: {
    deps: Deps;
    requestId: string;
    auth: Auth | null;
    poppy: PoppyVisit | null;
    cls: Classification;
    /** hands a request to this same app, in-process: how the MCP server calls the Store API (src/internal-call.ts) */
    dispatch: Dispatch;
    /** what the auth and Session middleware decided, for the log and `x-pmt-auth` (src/diag.ts). Set on `/api/*` only. */
    diag: Diag;
  };
};

export function cartOwnerOf(auth: Auth): CartOwner {
  return auth.anonymous ? { type: "anon", id: auth.sub } : { type: "user", id: auth.sub };
}

/** What a Poppy Session's signed-out cart is stored under: the agent, the User ID and the Session ID together (§5.3 step 4). */
export function poppyOwnerOf(key: SessionKey): CartOwner {
  return { type: "poppy", id: `${key.clientId}#${key.userId}#${key.sid}` };
}

/** The claim names our Auth0 Actions add to access tokens. */
export const CLAIM = {
  anonSub: "https://plantmeatree.net/anon_sub",
  email: "https://plantmeatree.net/email",
  emailVerified: "https://plantmeatree.net/email_verified",
  name: "https://plantmeatree.net/name",
} as const;
