import type { Subject } from "@plantmeatree/shared";
import { nowIso } from "./util.js";

export type AliasType = "auth0_anon" | "poppy_user" | "ucp_guest" | "mcp_guest" | "email";

export interface UserClaims {
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
}

/** Creates the user on first sight and keeps the profile fresh. `sub` is the Auth0 primary user id. */
export async function ensureUser(db: D1Database, claims: UserClaims): Promise<void> {
  await db
    .prepare(
      `INSERT INTO users (sub, email, email_verified, name) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(sub) DO UPDATE SET
         email = COALESCE(excluded.email, users.email),
         email_verified = CASE WHEN excluded.email IS NULL THEN users.email_verified ELSE excluded.email_verified END,
         name = COALESCE(excluded.name, users.name),
         last_seen_at = ?5`,
    )
    .bind(claims.sub, claims.email ?? null, claims.email_verified ? 1 : 0, claims.name ?? null, nowIso())
    .run();
}

export interface UserProfile {
  sub: string;
  email: string | null;
  email_verified: boolean;
  name: string | null;
  created_at: string;
}

/** The signed-in person's own profile row. Null before their first synced request. */
export async function getUserProfile(db: D1Database, sub: string): Promise<UserProfile | null> {
  const row = await db
    .prepare(`SELECT sub, email, email_verified, name, created_at FROM users WHERE sub = ?1`)
    .bind(sub)
    .first<Omit<UserProfile, "email_verified"> & { email_verified: number }>();
  return row ? { ...row, email_verified: row.email_verified === 1 } : null;
}

export type LinkResult = "created" | "existing" | "taken";

/**
 * Ties an alias (a guest id, a Poppy user, a verified email) to a user. An alias belongs to the first
 * user that claims it: "created" for a new link, "existing" when this user already had it, and "taken"
 * when another user owns it (the caller must not merge anything in that case).
 */
export async function linkAlias(
  db: D1Database,
  aliasType: AliasType,
  aliasId: string,
  userSub: string,
  source: string,
): Promise<LinkResult> {
  const res = await db
    .prepare(`INSERT OR IGNORE INTO identities (alias_type, alias_id, user_sub, source) VALUES (?1, ?2, ?3, ?4)`)
    .bind(aliasType, aliasId, userSub, source)
    .run();
  if ((res.meta.changes ?? 0) > 0) return "created";
  const row = await db
    .prepare(`SELECT user_sub FROM identities WHERE alias_type = ?1 AND alias_id = ?2`)
    .bind(aliasType, aliasId)
    .first<{ user_sub: string }>();
  return row?.user_sub === userSub ? "existing" : "taken";
}

/** The subject type an alias type is recorded under in `interactions`. */
export function subjectTypeOf(aliasType: AliasType): Subject["type"] | null {
  switch (aliasType) {
    case "auth0_anon":
      return "anon";
    case "poppy_user":
    case "ucp_guest":
    case "mcp_guest":
      return aliasType;
    default:
      return null;
  }
}

/** Orders a guest placed with an email the user has now proven they own. Returns how many were claimed. */
export async function claimGuestOrdersByEmail(db: D1Database, userSub: string, email: string): Promise<number> {
  const res = await db
    .prepare(`UPDATE orders SET user_sub = ?1 WHERE user_sub IS NULL AND lower(guest_email) = lower(?2)`)
    .bind(userSub, email)
    .run();
  return res.meta.changes ?? 0;
}
