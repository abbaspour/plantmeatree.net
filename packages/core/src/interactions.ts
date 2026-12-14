import type { Channel, InteractionAction, InteractionRow, Page, Subject } from "@plantmeatree/shared";
import { decodeCursor, encodeCursor, newId } from "./util.js";

export interface InteractionInput {
  subject: Subject;
  channel: Channel;
  agent_id?: string | null;
  agent_name?: string | null;
  /** the channel's claim about itself checked out (signature, token); false means "claimed only" */
  verified: boolean;
  signed_in: boolean;
  action: InteractionAction;
  resource_type?: string;
  resource_id?: string;
  summary: string;
  request_id?: string | null;
  user_agent?: string | null;
  ip_hash?: string | null;
}

export async function recordInteraction(db: D1Database, i: InteractionInput): Promise<void> {
  await db
    .prepare(
      `INSERT INTO interactions
         (id, subject_type, subject_id, channel, agent_id, agent_name, verified, signed_in,
          action, resource_type, resource_id, summary, request_id, user_agent, ip_hash)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)`,
    )
    .bind(
      newId("int"),
      i.subject.type,
      i.subject.id,
      i.channel,
      i.agent_id ?? null,
      i.agent_name ?? null,
      i.verified ? 1 : 0,
      i.signed_in ? 1 : 0,
      i.action,
      i.resource_type ?? null,
      i.resource_id ?? null,
      i.summary.slice(0, 300),
      i.request_id ?? null,
      i.user_agent?.slice(0, 300) ?? null,
      i.ip_hash ?? null,
    )
    .run();
}

interface Row {
  id: string;
  occurred_at: string;
  channel: Channel;
  agent_id: string | null;
  agent_name: string | null;
  verified: number;
  signed_in: number;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  summary: string;
}

export interface HistoryQuery {
  limit?: number;
  cursor?: string;
  channel?: string;
  action?: string;
}

/**
 * Everything a user did: under their own `sub`, and under every alias linked to them
 * (their earlier anonymous sessions, their Poppy user, UCP and MCP guest ids).
 */
export async function listHistory(db: D1Database, userSub: string, q: HistoryQuery = {}): Promise<Page<InteractionRow>> {
  const limit = Math.min(Math.max(q.limit ?? 25, 1), 100);
  const cursor = q.cursor ? decodeCursor(q.cursor) : null;
  const { results } = await db
    .prepare(
      `SELECT i.id, i.occurred_at, i.channel, i.agent_id, i.agent_name, i.verified, i.signed_in,
              i.action, i.resource_type, i.resource_id, i.summary
         FROM interactions i
        WHERE ( (i.subject_type = 'user' AND i.subject_id = ?1)
             OR EXISTS (SELECT 1 FROM identities d
                         WHERE d.user_sub = ?1 AND d.alias_id = i.subject_id
                           AND d.alias_type = CASE i.subject_type WHEN 'anon' THEN 'auth0_anon' ELSE i.subject_type END) )
          AND (?2 IS NULL OR i.channel = ?2)
          AND (?3 IS NULL OR i.action = ?3)
          AND (?4 IS NULL OR (i.occurred_at, i.id) < (?4, ?5))
        ORDER BY i.occurred_at DESC, i.id DESC
        LIMIT ?6`,
    )
    .bind(userSub, q.channel ?? null, q.action ?? null, cursor?.[0] ?? null, cursor?.[1] ?? null, limit + 1)
    .all<Row>();

  const page = results.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map((r) => ({
      id: r.id,
      occurred_at: r.occurred_at,
      channel: r.channel,
      agent_id: r.agent_id,
      agent_name: r.agent_name,
      verified: r.verified === 1,
      signed_in: r.signed_in === 1,
      action: r.action,
      resource_type: r.resource_type,
      resource_id: r.resource_id,
      summary: r.summary,
    })),
    next_cursor: results.length > limit && last ? encodeCursor(last.occurred_at, last.id) : null,
  };
}

/** Retention: history older than a year goes. Called by the daily cron. */
export async function purgeInteractions(db: D1Database, olderThanIso: string): Promise<number> {
  const res = await db.prepare(`DELETE FROM interactions WHERE occurred_at < ?1`).bind(olderThanIso).run();
  return res.meta.changes ?? 0;
}
