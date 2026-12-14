import { config, GUEST_SCOPE } from "./config.js";
import { storage } from "./storage.js";

/**
 * Guests have no account but still get a cart. Auth0 anonymous sessions give them a token for that:
 * POST /anonymous/token returns an access token (sub `anon@...`) and sets the `auth0_anon` cookie on the
 * Auth0 domain. When the guest later signs in, the same cookie rides along on /authorize, so the
 * `link-anonymous` Action can tell the API which guest this was and their cart and history follow them.
 *
 * A session is only created on the first cart write, never just for looking around.
 */
const KEY = "pmt.guest";
/** Treat a token as expired a little early so a request never starts with one that is about to lapse */
const SKEW_MS = 60_000;

interface Stored {
  token: string;
  expiresAt: number;
}

function read(): Stored | null {
  const raw = storage.get(KEY);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Stored>;
    return typeof v.token === "string" && typeof v.expiresAt === "number" ? { token: v.token, expiresAt: v.expiresAt } : null;
  } catch {
    return null;
  }
}

/** The guest token if there is one that is still good. Never creates a session. */
export function storedGuestToken(now = Date.now()): string | null {
  const s = read();
  return s && s.expiresAt - SKEW_MS > now ? s.token : null;
}

export function forgetGuestToken(): void {
  storage.remove(KEY);
}

let inflight: Promise<string> | null = null;

/** The guest token, creating the anonymous session if needed. Concurrent callers share one request. */
export function guestToken(): Promise<string> {
  const have = storedGuestToken();
  if (have) return Promise.resolve(have);
  inflight ??= createSession().finally(() => {
    inflight = null;
  });
  return inflight;
}

async function createSession(): Promise<string> {
  const res = await fetch(`https://${config.auth0Domain}/anonymous/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    // the auth0_anon cookie lives on the Auth0 domain
    credentials: "include",
    body: JSON.stringify({ client_id: config.clientId, audience: config.audience, scope: GUEST_SCOPE }),
  });
  if (!res.ok) throw new Error(`could not start a guest session (${res.status})`);
  const body = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!body.access_token) throw new Error("could not start a guest session");
  storage.set(KEY, JSON.stringify({ token: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 }));
  return body.access_token;
}

/**
 * After sign-in the account has taken over the guest's history, so the guest session is finished. This
 * only clears the cookie and our copy of the token; Auth0 doesn't invalidate the token itself.
 */
export async function endGuestSession(): Promise<void> {
  const had = read() !== null;
  forgetGuestToken();
  if (!had) return;
  try {
    await fetch(`https://${config.auth0Domain}/anonymous/logout`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ client_id: config.clientId }),
    });
  } catch {
    /* best effort */
  }
}
