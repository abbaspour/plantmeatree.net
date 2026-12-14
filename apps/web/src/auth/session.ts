import { createContext, useContext } from "react";

/** An AI agent that is driving this browser (Poppy browser join). */
export interface ActingAgent {
  /** the agent's id or client metadata URL; empty when only the guest login says an agent joined */
  id: string;
  /** the agent's own name for itself, when the API knows it */
  name: string | null;
  /** "guest": browsing as a guest; "signed_in": acting for the person who is signed in */
  state: "guest" | "signed_in";
  /** the scopes the agent's access token carries; null when unknown (the API couldn't be asked), and then the API decides */
  scopes: string[] | null;
  /** the Company ended the agent's Session (or it belongs to another account): this browser no longer acts for it */
  ended: boolean;
}

export interface SessionUser {
  sub: string;
  name: string | null;
  email: string | null;
  picture: string | null;
}

/**
 * What the rest of the app knows about the visitor. Only AuthProvider talks to Auth0; everything else reads
 * this, which also makes the pages easy to test without a tenant.
 */
export interface Session {
  /**
   * `loading` until Auth0 has restored (or ruled out) a signed-in session. `guest` has no account: a signed-out visitor, an
   * agent browsing as a guest after a join, or an agent whose Session has ended. `user` is signed in to an account.
   */
  status: "loading" | "guest" | "user";
  user: SessionUser | null;
  agent: ActingAgent | null;
  login: (returnTo?: string) => Promise<void>;
  logout: () => void;
}

const signedOut: Session = {
  status: "guest",
  user: null,
  agent: null,
  login: async () => {},
  logout: () => {},
};

export const SessionContext = createContext<Session>(signedOut);

export function useSession(): Session {
  return useContext(SessionContext);
}

/**
 * Can the visitor do what `scope` allows? A person can do everything the website offers (the API checks anyway). An agent can do
 * what its token's scopes allow, and nothing once its Session has ended. Pages hide what this says no to.
 */
export function can(session: Session, scope: string): boolean {
  const agent = session.agent;
  if (!agent) return true;
  if (agent.ended) return false;
  return agent.scopes === null || agent.scopes.includes(scope);
}

/** An Auth0 anonymous subject: the login of an agent's browser that joined as a guest. Told by `sub_profile`, or by `anon@`. */
export function isAnonymousClaims(claims: Record<string, unknown> | undefined): boolean {
  if (!claims) return false;
  const profile = typeof claims.sub_profile === "string" ? claims.sub_profile.split(/\s+/) : [];
  return profile.includes("urn:auth0:anonymous_user") || (typeof claims.sub === "string" && claims.sub.startsWith("anon@"));
}

/**
 * The acting agent from the ID token's `act`, if Auth0 put it there. Only a fallback: Auth0 names the agent in the access token,
 * which the website asks the API about (`GET /api/session`).
 */
export function agentFromClaims(claims: Record<string, unknown> | undefined): ActingAgent | null {
  const act = claims?.act;
  if (!act || typeof act !== "object") return null;
  const id = (act as { sub?: unknown }).sub;
  if (typeof id !== "string" || !id) return null;
  return { id, name: null, state: isAnonymousClaims(claims) ? "guest" : "signed_in", scopes: null, ended: false };
}

/** What to call the signed-in person: the name on their profile, else their email, else null (the caller has its own words). */
export function displayName(user: SessionUser | null): string | null {
  return user?.name?.trim() || user?.email?.trim() || null;
}

/** The agent's own name, else one we recognise from its id, else the host of its metadata URL, else a generic name. */
export function agentName(agent: ActingAgent): string {
  if (agent.name) return agent.name;
  const known: Array<[RegExp, string]> = [
    [/muse/i, "Muse"],
    [/claude|anthropic/i, "Claude"],
    [/chatgpt|openai/i, "ChatGPT"],
    [/gemini|google/i, "Gemini"],
  ];
  for (const [re, name] of known) if (re.test(agent.id)) return name;
  try {
    return new URL(agent.id).hostname;
  } catch {
    return "An AI agent";
  }
}
