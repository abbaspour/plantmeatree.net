/*
 * Adapted from poppy-sample-company-cloudflare-auth0 (src/web/poppy-session.ts), over a pluggable store.
 */
import type { AgentInfo } from "./identity.js";
import type { SessionKey, SessionRecord, SessionStore } from "./store.js";

/**
 * How the website's session for an agent relates to the Poppy Session the agent works in at the APIs (§6: the Company
 * sees one Session, whether the agent uses its APIs or its browser).
 */
export type SessionLink =
  /** the ID token doesn't name the agent's client metadata URL, so its Session record can't be found */
  | { status: "unlinked" }
  /** the agent hasn't called the APIs in this Session yet, so the Company has no record of it */
  | { status: "no_record"; key: SessionKey }
  | { status: "active"; key: SessionKey; record: SessionRecord }
  /** the Company ended the Session (§5.5): the website stops acting for it */
  | { status: "ended"; key: SessionKey }
  /** the Session acts for another account than this login (§5.4) */
  | { status: "account_mismatch"; key: SessionKey };

/**
 * The agent's client metadata URL, which is the `client_id` its Session JWTs carry (§5.2). Auth0 puts it in act.sub when the
 * agent's application isn't linked to an agent; a linked one has an Auth0 agent ID there instead.
 */
function agentClientId(agent: AgentInfo): string | undefined {
  try {
    const url = new URL(agent.id);
    return url.protocol === "https:" ? agent.id : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Finds the Poppy Session record for an agent's website session. Both surfaces key it by the agent, the Session ID and the
 * User ID together: Session IDs are the agents' own, so another agent's, or another user's, can be the same.
 * `account` is the signed-in account, if the visitor is signed in.
 *
 * When the token names the agent by an Auth0 agent ID there is no client metadata URL, so the Session is found by its Session ID
 * and User ID alone. That is only trusted when exactly one live Session matches and no other agent ID has joined it: the first
 * join ties the Session to its agent ID. Anything else is `unlinked`, never a guess.
 */
export async function linkPoppySession(store: SessionStore, agent: AgentInfo, account: string | null): Promise<SessionLink> {
  if (!agent.userId) return { status: "unlinked" };
  const clientId = agentClientId(agent);

  let key: SessionKey;
  let record: SessionRecord | null;
  if (clientId) {
    key = { clientId, sid: agent.sessionId, userId: agent.userId };
    record = await store.get(key);
    if (!record) return { status: "no_record", key };
  } else {
    const candidates = (await store.find(agent.sessionId, agent.userId)).filter((r) => r.agent_ref === null || r.agent_ref === agent.id);
    if (candidates.length !== 1) return { status: "unlinked" };
    record = candidates[0]!;
    key = { clientId: record.client_id, sid: record.sid, userId: record.user_id };
    if (!record.ended && !(await store.bindAgent(key, agent.id))) return { status: "unlinked" };
  }
  if (record.ended) return { status: "ended", key };
  if (account && record.account && record.account !== account) return { status: "account_mismatch", key };
  return { status: "active", key, record };
}
