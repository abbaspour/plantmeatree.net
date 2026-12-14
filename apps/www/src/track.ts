import type { Classification } from "@plantmeatree/channel";
import { recordInteraction } from "@plantmeatree/core";
import type { InteractionAction, Subject } from "@plantmeatree/shared";
import type { Context } from "hono";
import type { AppEnv } from "./app-context.js";
import type { Env } from "./env.js";
import { sha256Hex } from "./tokens.js";

export interface TrackInput {
  action: InteractionAction;
  resource_type?: string;
  resource_id?: string;
  summary: string;
  /** overrides who did it, when the request itself doesn't say (a Stripe webhook) */
  subject?: Subject | null;
}

/** What recording an interaction needs to know about the request. Both the REST API and MCP build one. */
export interface Tracking {
  env: Env;
  waitUntil: (p: Promise<unknown>) => void;
  cls: Classification;
  requestId: string;
  userAgent?: string | null;
  ip?: string | null;
}

export function trackingOf(c: Context<AppEnv>): Tracking {
  return {
    env: c.env,
    waitUntil: (p) => c.executionCtx.waitUntil(p),
    cls: c.get("cls"),
    requestId: c.get("requestId"),
    userAgent: c.req.header("user-agent"),
    ip: c.req.header("cf-connecting-ip"),
  };
}

/**
 * Writes one row of the user's history, tagged with the channel and agent the request came from.
 * It runs after the response (`waitUntil`) and never fails a request. A visitor we can't identify yet
 * (no session at all) has no history to add to, so nothing is recorded.
 */
export function record(t: Tracking, i: TrackInput): void {
  const subject = i.subject === undefined ? t.cls.subject : i.subject;
  if (!subject) return;
  const run = async () => {
    await recordInteraction(t.env.DB, {
      subject,
      channel: t.cls.channel,
      agent_id: t.cls.agent_id,
      agent_name: t.cls.agent_name,
      verified: t.cls.verified,
      signed_in: t.cls.signed_in,
      action: i.action,
      resource_type: i.resource_type,
      resource_id: i.resource_id,
      summary: i.summary,
      request_id: t.requestId,
      user_agent: t.userAgent,
      // Only a salted hash is kept: enough to tell visits apart, not to find a person.
      ip_hash: t.ip ? (await sha256Hex(`${t.env.IP_HASH_SALT}:${t.ip}`)).slice(0, 32) : null,
    });
  };
  t.waitUntil(run().catch((e) => console.error("interaction not recorded", e)));
}

export function track(c: Context<AppEnv>, i: TrackInput): void {
  record(trackingOf(c), i);
}
