import { forgetGuestToken, guestToken, storedGuestToken } from "./guest.js";

/** An error answer from the Store API. `code` is the API's `error` value, for example `quantity_limit`. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * The Company ended the Poppy Session an agent's browser belongs to (or it belongs to another account), so every API call now
 * answers `session_ended`. The banner tells the person; this is how it hears.
 */
const sessionEndedListeners = new Set<() => void>();
export function onSessionEnded(listener: () => void): () => void {
  sessionEndedListeners.add(listener);
  return () => sessionEndedListeners.delete(listener);
}

export function isApiError(e: unknown, code?: string): e is ApiError {
  return e instanceof ApiError && (code === undefined || e.code === code);
}

/**
 * Who a request is made as.
 *  - `none`      no token (public pages, and links that carry their own signed token)
 *  - `optional`  a token only if the visitor already has one (browsing is attributed, but never starts a session)
 *  - `guest-ok`  the account's token, else a guest token, starting a guest session if needed (the cart)
 *  - `user`      the account's token, and fail if signed out (orders, history)
 */
export type AuthMode = "none" | "optional" | "guest-ok" | "user";

type UserTokenProvider = () => Promise<string | null>;

let userToken: UserTokenProvider | null = null;
let markReady: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  markReady = resolve;
});

/**
 * Registered by the auth provider once Auth0 has finished loading. Requests wait for it, so nothing is
 * sent as a guest in the instant before a returning visitor's session is restored.
 */
export function setUserTokenProvider(provider: UserTokenProvider): void {
  userToken = provider;
  markReady();
}

/** Does this visitor already have a session (account or guest)? Used to avoid creating one just to look. */
export async function hasSession(): Promise<boolean> {
  await ready;
  return (await userToken?.()) != null || storedGuestToken() !== null;
}

interface Picked {
  token: string | null;
  kind: "user" | "guest" | null;
}

async function pickToken(mode: AuthMode): Promise<Picked> {
  if (mode === "none") return { token: null, kind: null };
  await ready;
  const user = (await userToken?.()) ?? null;
  if (user) return { token: user, kind: "user" };
  if (mode === "user") throw new ApiError(401, "sign_in_required", "Please sign in.");
  if (mode === "optional") {
    const g = storedGuestToken();
    return g ? { token: g, kind: "guest" } : { token: null, kind: null };
  }
  return { token: await guestToken(), kind: "guest" };
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  auth?: AuthMode;
  signal?: AbortSignal;
}

async function toError(res: Response): Promise<ApiError> {
  let code = "";
  let message = "";
  try {
    const body = (await res.json()) as { error?: string; error_description?: string };
    code = body.error ?? "";
    message = body.error_description ?? "";
  } catch {
    /* challenges (401) have no body */
  }
  if (!code && res.status === 401) code = /error="([^"]+)"/.exec(res.headers.get("www-authenticate") ?? "")?.[1] ?? "sign_in_required";
  return new ApiError(res.status, code || "request_failed", message || friendly(res.status));
}

function friendly(status: number): string {
  if (status === 401) return "Please sign in.";
  if (status === 403) return "You don't have permission to do that.";
  if (status === 404) return "We couldn't find that.";
  if (status === 429) return "Too many requests. Please wait a moment and try again.";
  return status >= 500 ? "Something went wrong on our side. Please try again." : "That didn't work.";
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, auth = "guest-ok", signal } = options;

  const attempt = async (canRetry: boolean): Promise<T> => {
    const picked = await pickToken(auth);
    const headers = new Headers({ accept: "application/json" });
    if (body !== undefined) headers.set("content-type", "application/json");
    if (picked.token) headers.set("authorization", `Bearer ${picked.token}`);
    const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal });

    // An expired or revoked guest token: start a fresh guest session once and carry on.
    if (res.status === 401 && picked.kind === "guest" && canRetry) {
      forgetGuestToken();
      return attempt(false);
    }
    if (!res.ok) {
      const error = await toError(res);
      if (error.code === "session_ended") for (const listener of sessionEndedListeners) listener();
      throw error;
    }
    return (res.status === 204 ? undefined : await res.json()) as T;
  };
  return attempt(true);
}
