import { purgeInteractions } from "@plantmeatree/core";
import type { Deps } from "./deps.js";
import { drainOutbox } from "./email/drain.js";
import { resendMailer } from "./email/mailer.js";
import type { Env } from "./env.js";
import { assertTestMode, stripeClient } from "./stripe/client.js";

const DAY = 86_400_000;

/**
 * Every few minutes: send due email, and once the clock passes the hour, tidy up.
 * Retention: history for a year, UCP idempotency keys for 48 hours, Poppy feedback for 90 days, Poppy Sessions (live or ended) a
 * month after their last request.
 */
export async function runCron(env: Env, deps: Deps = {}, now = new Date()): Promise<Record<string, number>> {
  const mailer = deps.mailer ?? resendMailer(env.RESEND_API_KEY, env.EMAIL_FROM);
  let stripe = deps.stripe;
  if (!stripe && env.STRIPE_SECRET_KEY) {
    assertTestMode(env.STRIPE_SECRET_KEY);
    stripe = stripeClient(env.STRIPE_SECRET_KEY);
  }
  const mail = await drainOutbox(env, mailer, stripe, deps);

  const iso = (ms: number) => new Date(now.getTime() - ms).toISOString();
  const interactions = await purgeInteractions(env.DB, iso(365 * DAY));
  const idempotency = (await env.DB.prepare(`DELETE FROM idempotency WHERE created_at < ?1`).bind(iso(2 * DAY)).run()).meta.changes ?? 0;
  const feedback = (await env.DB.prepare(`DELETE FROM feedback WHERE created_at < ?1`).bind(iso(90 * DAY)).run()).meta.changes ?? 0;
  const poppySessions = (await env.DB.prepare(`DELETE FROM poppy_sessions WHERE last_seen_at < ?1`).bind(iso(30 * DAY)).run()).meta.changes ?? 0;
  const checkouts =
    (
      await env.DB.prepare(
        `UPDATE checkouts SET status = 'canceled', updated_at = ?1
          WHERE status IN ('incomplete','requires_escalation','ready_for_complete') AND expires_at < ?1`,
      )
        .bind(now.toISOString())
        .run()
    ).meta.changes ?? 0;
  return { emails_sent: mail.sent, emails_failed: mail.failed, interactions, idempotency, feedback, poppy_sessions: poppySessions, checkouts_expired: checkouts };
}
