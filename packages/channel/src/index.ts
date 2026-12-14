import type { Channel, Subject } from "@plantmeatree/shared";

/**
 * Works out how a request reached us, from the shape of the traffic. It never trusts a header on its own:
 * each channel's claim comes with a `verified` flag that the caller computed (Session JWT, RFC 9421
 * signature, validated bearer token). A claim that fails verification is still recorded, with
 * `verified: false`, and is never upgraded.
 */

/** Claims of a bearer token the caller has already validated, or undefined when there was none. */
export interface TokenClaims {
  sub: string;
  client_id?: string;
  azp?: string;
  /** Auth0's profile marker: `urn:auth0:anonymous_user` for an anonymous session */
  sub_profile?: string;
  /** set when an agent drives the browser (Poppy browser join) */
  act?: { sub?: string; client_id?: string; poppy_agent_id?: string; [k: string]: unknown };
}

export interface PoppySignal {
  verified: boolean;
  /** the agent's client metadata URL */
  clientId?: string;
  agentName?: string;
  /** the Session's User ID, for signed-out Sessions */
  userId?: string;
}

export interface UcpSignal {
  verified: boolean;
  /** the platform profile URL from `UCP-Agent` */
  profileUrl?: string;
  agentName?: string;
  /** an id for a buyer who isn't linked to an account */
  guestId?: string;
}

export interface WebBotAuthSignal {
  verified: boolean;
  /** the `Signature-Agent` directory URL */
  agent?: string;
  agentName?: string;
}

/** Set for the MCP endpoint, and for a Store API request the MCP server made (it calls the Store API for every tool). */
export interface McpSignal {
  /** MCP `clientInfo.name`, or the User-Agent when the request carries none */
  clientName?: string;
}

export interface Facts {
  path: string;
  claims?: TokenClaims;
  poppy?: PoppySignal;
  ucp?: UcpSignal;
  webBotAuth?: WebBotAuthSignal;
  mcp?: McpSignal;
}

export interface Classification {
  channel: Channel;
  agent_id: string | null;
  agent_name: string | null;
  /** the channel's claim checked out. For plain web there is no claim, so it is true */
  verified: boolean;
  signed_in: boolean;
  /** who did it; null when we can't tell (a first visit with no session) */
  subject: Subject | null;
}

export function isAnonymous(claims: TokenClaims | undefined): boolean {
  if (!claims) return false;
  return claims.sub.startsWith("anon@") || (claims.sub_profile ?? "").split(/\s+/).includes("urn:auth0:anonymous_user");
}

/** Friendly names for the platforms we expect, from a client name or id. */
export function knownAgentName(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const s = raw.toLowerCase();
  if (/chatgpt|openai/.test(s)) return "ChatGPT";
  if (/claude|anthropic/.test(s)) return "Claude";
  if (/gemini|google/.test(s)) return "Gemini";
  if (/muse|meta\.com|facebook/.test(s)) return "Muse";
  return null;
}

function tokenSubject(claims: TokenClaims | undefined): Subject | null {
  if (!claims) return null;
  return isAnonymous(claims) ? { type: "anon", id: claims.sub } : { type: "user", id: claims.sub };
}

export function classify(f: Facts): Classification {
  const signedIn = Boolean(f.claims) && !isAnonymous(f.claims);
  const fromToken = tokenSubject(f.claims);
  const clientId = f.claims?.client_id ?? f.claims?.azp;

  // 1. A Poppy Session header
  if (f.poppy) {
    const p = f.poppy;
    const subject: Subject | null = signedIn
      ? fromToken
      : p.verified && p.clientId && p.userId
        ? { type: "poppy_user", id: `${p.clientId}#${p.userId}` }
        : fromToken;
    return {
      channel: "poppy",
      agent_id: p.clientId ?? null,
      agent_name: p.agentName ?? knownAgentName(p.clientId),
      verified: p.verified,
      signed_in: signedIn,
      subject,
    };
  }

  // 2. A UCP-Agent header with a signed request
  if (f.ucp) {
    const u = f.ucp;
    const subject: Subject | null = signedIn ? fromToken : u.verified && u.guestId ? { type: "ucp_guest", id: u.guestId } : fromToken;
    return {
      channel: "ucp",
      agent_id: u.profileUrl ?? null,
      agent_name: u.agentName ?? knownAgentName(u.profileUrl),
      verified: u.verified,
      signed_in: signedIn,
      subject,
    };
  }

  // 3. The MCP endpoint, or a Store API request the MCP server made for one of its tools
  if (f.mcp || f.path === "/mcp" || f.path.startsWith("/mcp/")) {
    const name = knownAgentName(clientId) ?? knownAgentName(f.mcp?.clientName) ?? f.mcp?.clientName ?? null;
    // a guest has an Auth0 anonymous-session token the MCP server started for them, so the token says who it is
    const subject: Subject | null = fromToken;
    return {
      channel: "mcp",
      agent_id: clientId ?? null,
      agent_name: name,
      // a validated token's client id is verified; a client name alone is only a claim
      verified: Boolean(clientId),
      signed_in: signedIn,
      subject,
    };
  }

  // 4. An agent driving a browser: the token's actor names it (Poppy browser join)
  if (f.claims?.act) {
    const act = f.claims.act;
    return {
      channel: "poppy_browser",
      agent_id: act.sub ?? null,
      agent_name: knownAgentName(act.sub) ?? knownAgentName(act.client_id) ?? act.poppy_agent_id ?? null,
      verified: true,
      signed_in: signedIn,
      subject: fromToken,
    };
  }

  // 5. A browsing agent that signs its requests (Web Bot Auth)
  if (f.webBotAuth) {
    const w = f.webBotAuth;
    return {
      channel: "web_agent",
      agent_id: w.agent ?? null,
      agent_name: w.agentName ?? knownAgentName(w.agent),
      verified: w.verified,
      signed_in: signedIn,
      subject: fromToken,
    };
  }

  // 6. A person
  return { channel: "web", agent_id: null, agent_name: null, verified: true, signed_in: signedIn, subject: fromToken };
}
