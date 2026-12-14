import { newId, nowIso } from "./util.js";

/** `ucp_webhook` is not an email: `to_email` then holds the UCP platform's profile URL, and the order notice is sent to it. */
export type EmailKind = "invoice" | "order_notification" | "ucp_webhook";

export interface OutboxRow {
  id: string;
  kind: EmailKind;
  to_email: string;
  payload: { order_id: string };
  attempts: number;
}

const MAX_ATTEMPTS = 6;

export async function enqueueEmail(db: D1Database, kind: EmailKind, toEmail: string, orderId: string): Promise<string> {
  const id = newId("out");
  await db
    .prepare(`INSERT INTO outbox (id, kind, to_email, payload) VALUES (?1, ?2, ?3, ?4)`)
    .bind(id, kind, toEmail, JSON.stringify({ order_id: orderId }))
    .run();
  return id;
}

/** Messages that are due, oldest first. */
export async function dueEmails(db: D1Database, limit = 20): Promise<OutboxRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, kind, to_email, payload, attempts FROM outbox
        WHERE status = 'pending' AND next_attempt_at <= ?1 ORDER BY created_at LIMIT ?2`,
    )
    .bind(nowIso(), limit)
    .all<Omit<OutboxRow, "payload"> & { payload: string }>();
  return results.map((r) => ({ ...r, payload: JSON.parse(r.payload) as OutboxRow["payload"] }));
}

export async function markSent(db: D1Database, id: string): Promise<void> {
  await db.prepare(`UPDATE outbox SET status = 'sent', last_error = NULL WHERE id = ?1`).bind(id).run();
}

/** Retries with growing delays (1, 2, 4, 8, 16 minutes), then gives up and keeps the error. */
export async function markFailed(db: D1Database, row: OutboxRow, error: string): Promise<void> {
  const attempts = row.attempts + 1;
  if (attempts >= MAX_ATTEMPTS) {
    await db.prepare(`UPDATE outbox SET status = 'failed', attempts = ?1, last_error = ?2 WHERE id = ?3`).bind(attempts, error.slice(0, 500), row.id).run();
    return;
  }
  const next = new Date(Date.now() + 2 ** (attempts - 1) * 60_000).toISOString();
  await db
    .prepare(`UPDATE outbox SET attempts = ?1, last_error = ?2, next_attempt_at = ?3 WHERE id = ?4`)
    .bind(attempts, error.slice(0, 500), next, row.id)
    .run();
}
