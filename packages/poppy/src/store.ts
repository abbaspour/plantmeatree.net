/** A Session is found by the Personal Agent's client_id, the Session ID the agent chose, and the User ID (§5.3 step 4). */
export interface SessionKey {
  clientId: string;
  sid: string;
  userId: string;
}

/** What the Company keeps about a Session (§5.3 step 4). The Company decides how long a Session lasts (§5.5). */
export interface SessionRecord {
  client_id: string;
  sid: string;
  user_id: string;
  agent_id: string | null;
  protocol_version: string;
  created_at: string;
  last_seen_at: string;
  requests: number;
  ended: boolean;
  /** the account a signed-in request used, so a second account can be refused (§5.4) */
  account: string | null;
  /**
   * The Auth0 agent ID that joined a browser to this Session, when the join named the agent by that ID rather than by its client
   * metadata URL. The first join sets it; a different agent ID never joins the Session afterwards.
   */
  agent_ref: string | null;
}

export interface SessionStore {
  /** The Session's record, or null if there is none or it has lapsed. */
  get(key: SessionKey): Promise<SessionRecord | null>;
  /** Notes a request: creates the record if the Session is new, otherwise counts the request and updates `last_seen_at`. */
  touch(record: SessionRecord): Promise<void>;
  /**
   * Ties the Session to an account if it has none yet, and says which account it is tied to afterwards. It is atomic:
   * of two requests for different accounts racing to be first, only one wins (§5.4).
   */
  bind(key: SessionKey, account: string): Promise<{ account: string; first: boolean }>;
  /**
   * Every live Session with this Session ID and User ID, whatever agent it belongs to. A join that names the agent by an Auth0
   * agent ID has no client metadata URL to build a key from, so this is how its Session is found.
   */
  find(sid: string, userId: string): Promise<SessionRecord[]>;
  /** Ties the Session to the agent ID of a browser join if none is tied yet. True when it is tied to this ID afterwards. */
  bindAgent(key: SessionKey, agentRef: string): Promise<boolean>;
  /** The Company ends the Session (§5.5). Later requests get `session_ended`. */
  end(key: SessionKey): Promise<void>;
}

export const SESSION_TTL_SECONDS = 24 * 60 * 60;

const k = (key: SessionKey) => JSON.stringify([key.clientId, key.sid, key.userId]);

/** In-memory store, for tests. */
export class MemorySessionStore implements SessionStore {
  readonly records = new Map<string, SessionRecord>();

  async get(key: SessionKey): Promise<SessionRecord | null> {
    const r = this.records.get(k(key));
    return r ? structuredClone(r) : null;
  }

  async touch(record: SessionRecord): Promise<void> {
    const key = k({ clientId: record.client_id, sid: record.sid, userId: record.user_id });
    const have = this.records.get(key);
    if (!have) this.records.set(key, structuredClone(record));
    else {
      have.last_seen_at = record.last_seen_at;
      have.requests += 1;
    }
  }

  async bind(key: SessionKey, account: string): Promise<{ account: string; first: boolean }> {
    const r = this.records.get(k(key));
    if (!r) throw new Error("no such Session");
    if (r.account === null) {
      r.account = account;
      return { account, first: true };
    }
    return { account: r.account, first: false };
  }

  async find(sid: string, userId: string): Promise<SessionRecord[]> {
    return [...this.records.values()].filter((r) => r.sid === sid && r.user_id === userId).map((r) => structuredClone(r));
  }

  async bindAgent(key: SessionKey, agentRef: string): Promise<boolean> {
    const r = this.records.get(k(key));
    if (!r) return false;
    if (r.agent_ref === null) r.agent_ref = agentRef;
    return r.agent_ref === agentRef;
  }

  async end(key: SessionKey): Promise<void> {
    const r = this.records.get(k(key));
    if (r) r.ended = true;
  }
}
