import { decodeJwt } from "jose";
import { type TokenService, TokenServiceError } from "../auth0-tokens.js";
import { sha256Hex } from "../tokens.js";
import { MCP_SCOPES } from "./access.js";

/**
 * Exchanged tokens, cached for as long as they (and the MCP token they came from) last, as Auth0 asks: an exchange per tool
 * call would be slow and run into rate limits. Kept in this isolate's memory only, never in KV: they are bearer tokens. The key
 * is a hash of the MCP token, so a token Auth0 refreshed gets a fresh exchange.
 */
const cache = new Map<string, { token: string; until: number }>();
const MAX_ENTRIES = 500;
/** Treat a token as expired a little early, so a call never starts with one about to lapse */
const SKEW_MS = 30_000;

export interface SubjectToken {
  /** the MCP access token, as the client sent it */
  raw: string;
  scopes: readonly string[];
  /** its expiry, unix seconds */
  exp: number | null;
}

/**
 * The scopes the exchange asks for: the Store API ones the MCP token carries, so the new token can never do more than the person
 * let the MCP client do. With none of them, `openid` alone, which lets the Store API say who the person is and nothing else.
 */
export function exchangeScope(scopes: readonly string[]): string {
  const wanted = scopes.filter((s) => (MCP_SCOPES as readonly string[]).includes(s));
  return wanted.length ? wanted.join(" ") : "openid";
}

/** A Store API token for the person behind an MCP token: On-Behalf-Of token exchange (RFC 8693), cached. */
export async function storeTokenOnBehalfOf(tokens: TokenService, subject: SubjectToken, now = Date.now()): Promise<string> {
  const key = await sha256Hex(subject.raw);
  const hit = cache.get(key);
  if (hit && hit.until > now) return hit.token;
  if (hit) cache.delete(key);

  const scope = exchangeScope(subject.scopes);
  const issued = await tokens.onBehalfOf(subject.raw, scope);
  // Auth0 grants from the client grant and the request; a token wider than the request is refused rather than used
  const granted = String(decodeJwt(issued.accessToken).scope ?? "").split(" ").filter(Boolean);
  const asked = new Set(scope.split(" "));
  const extra = granted.filter((s) => !asked.has(s) && s !== "openid");
  if (extra.length) throw new TokenServiceError("scope_widened", `the exchanged token carries scopes the MCP token didn't: ${extra.join(" ")}`);

  const until = Math.min(now + issued.expiresIn * 1000, subject.exp ? subject.exp * 1000 : Infinity) - SKEW_MS;
  if (until > now) {
    // Oldest first: a Map keeps insertion order
    while (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value!);
    cache.set(key, { token: issued.accessToken, until });
  }
  return issued.accessToken;
}

/** For tests: forget every exchanged token. */
export const clearExchangeCache = (): void => cache.clear();
