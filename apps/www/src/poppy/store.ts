import { SESSION_TTL_SECONDS, type SessionKey, type SessionRecord, type SessionStore } from "@plantmeatree/poppy";

interface Row {
  client_id: string;
  sid: string;
  user_id: string;
  agent_id: string | null;
  account_sub: string | null;
  agent_ref: string | null;
  ended: number;
  protocol_version: string | null;
  created_at: string;
  last_seen_at: string;
  requests: number;
}

function toRecord(row: Row): SessionRecord {
  return {
    client_id: row.client_id,
    sid: row.sid,
    user_id: row.user_id,
    agent_id: row.agent_id,
    protocol_version: row.protocol_version ?? "1.0",
    created_at: row.created_at,
    last_seen_at: row.last_seen_at,
    requests: row.requests,
    ended: row.ended === 1,
    account: row.account_sub,
    agent_ref: row.agent_ref,
  };
}

/**
 * Poppy Sessions in D1 (`poppy_sessions`), so the API and the website see one record and updates are atomic.
 * A Session lapses a day after its last request (§5.5, the Company's choice); an ended one stays ended.
 */
export class D1SessionStore implements SessionStore {
  constructor(private readonly db: D1Database) {}

  async get(key: SessionKey): Promise<SessionRecord | null> {
    const row = await this.db
      .prepare(`SELECT * FROM poppy_sessions WHERE client_id = ?1 AND sid = ?2 AND user_id = ?3`)
      .bind(key.clientId, key.sid, key.userId)
      .first<Row>();
    if (!row) return null;
    const idle = Date.now() - Date.parse(row.last_seen_at);
    if (!row.ended && idle > SESSION_TTL_SECONDS * 1000) {
      // lapsed: the next request starts a new Session under the same ids, with no account and an empty cart
      await this.db.prepare(`DELETE FROM poppy_sessions WHERE client_id = ?1 AND sid = ?2 AND user_id = ?3`).bind(key.clientId, key.sid, key.userId).run();
      return null;
    }
    return toRecord(row);
  }

  async find(sid: string, userId: string): Promise<SessionRecord[]> {
    const cutoff = new Date(Date.now() - SESSION_TTL_SECONDS * 1000).toISOString();
    const { results } = await this.db
      .prepare(`SELECT * FROM poppy_sessions WHERE sid = ?1 AND user_id = ?2 AND (ended = 1 OR last_seen_at > ?3) LIMIT 3`)
      .bind(sid, userId, cutoff)
      .all<Row>();
    return results.map(toRecord);
  }

  async bindAgent(key: SessionKey, agentRef: string): Promise<boolean> {
    await this.db
      .prepare(`UPDATE poppy_sessions SET agent_ref = ?4 WHERE client_id = ?1 AND sid = ?2 AND user_id = ?3 AND agent_ref IS NULL`)
      .bind(key.clientId, key.sid, key.userId, agentRef)
      .run();
    const row = await this.db
      .prepare(`SELECT agent_ref FROM poppy_sessions WHERE client_id = ?1 AND sid = ?2 AND user_id = ?3`)
      .bind(key.clientId, key.sid, key.userId)
      .first<{ agent_ref: string | null }>();
    return row?.agent_ref === agentRef;
  }

  async touch(r: SessionRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO poppy_sessions (client_id, sid, user_id, agent_id, protocol_version, created_at, last_seen_at, requests)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1)
         ON CONFLICT (client_id, sid, user_id) DO UPDATE SET last_seen_at = excluded.last_seen_at, requests = requests + 1`,
      )
      .bind(r.client_id, r.sid, r.user_id, r.agent_id, r.protocol_version, r.created_at, r.last_seen_at)
      .run();
  }

  async bind(key: SessionKey, account: string): Promise<{ account: string; first: boolean }> {
    const won = await this.db
      .prepare(`UPDATE poppy_sessions SET account_sub = ?4 WHERE client_id = ?1 AND sid = ?2 AND user_id = ?3 AND account_sub IS NULL`)
      .bind(key.clientId, key.sid, key.userId, account)
      .run();
    if ((won.meta.changes ?? 0) > 0) return { account, first: true };
    const row = await this.db
      .prepare(`SELECT account_sub FROM poppy_sessions WHERE client_id = ?1 AND sid = ?2 AND user_id = ?3`)
      .bind(key.clientId, key.sid, key.userId)
      .first<{ account_sub: string | null }>();
    if (!row?.account_sub) throw new Error("no such Session");
    return { account: row.account_sub, first: false };
  }

  /**
   * Notes that an agent's browser acted in the Session, as a guest or signed in. True only for the first such request in that
   * state, so each join is recorded once, even when the browser's first requests race. A browser that joined as a guest and
   * later signs in joins again: the person's history gets its own line.
   */
  async markBrowserJoined(key: SessionKey, signedIn: boolean): Promise<boolean> {
    const column = signedIn ? "browser_joined_signed_in_at" : "browser_joined_at";
    const won = await this.db
      .prepare(`UPDATE poppy_sessions SET ${column} = ?4 WHERE client_id = ?1 AND sid = ?2 AND user_id = ?3 AND ${column} IS NULL`)
      .bind(key.clientId, key.sid, key.userId, new Date().toISOString())
      .run();
    return (won.meta.changes ?? 0) > 0;
  }

  async end(key: SessionKey): Promise<void> {
    await this.db.prepare(`UPDATE poppy_sessions SET ended = 1 WHERE client_id = ?1 AND sid = ?2 AND user_id = ?3`).bind(key.clientId, key.sid, key.userId).run();
  }
}
