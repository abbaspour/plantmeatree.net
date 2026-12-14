import type { Deps } from "../deps.js";
import type { Jwk } from "./httpsig.js";
import { UcpError } from "./errors.js";

/** What we need to know about the platform that is calling us, read from its profile. */
export interface PlatformProfile {
  /** the profile URL named in `UCP-Agent` */
  url: string;
  host: string;
  version: string;
  capabilities: Record<string, Array<{ version: string; config?: Record<string, unknown> }>>;
  keys: Jwk[];
  fetchedAt: number;
}

const MAX_BYTES = 128 * 1024;
/** UCP's floor: never trust a cached profile for less than a minute, and don't keep one forever either. */
const TTL_MS = 5 * 60_000;
export const REFRESH_FLOOR_MS = 60_000;
const cache = new Map<string, PlatformProfile>();

/** `profile="https://…"` from the `UCP-Agent` dictionary. */
export function parseUcpAgent(header: string | null | undefined): string {
  const m = header ? /(?:^|[\s,;])profile="([^"]+)"/.exec(header) : null;
  if (!m?.[1]) throw new UcpError(400, "invalid_profile_url", "UCP-Agent must be a dictionary with a quoted profile URL, as in: profile=\"https://platform.example/.well-known/ucp\"");
  return m[1];
}

/**
 * A platform's profile is fetched by us, so the URL is checked first: https only, a real host name (no addresses, no
 * `localhost`, no internal names), no credentials, the default port. Redirects are never followed (see below).
 */
export function assertFetchable(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new UcpError(400, "invalid_profile_url", "the profile URL isn't a URL");
  }
  const host = u.hostname.toLowerCase();
  const isAddress = /^[\d.]+$/.test(host) || host.includes(":") || host.startsWith("[");
  const internal = host === "localhost" || !host.includes(".") || /\.(local|localhost|internal|lan|home|corp)$/.test(host);
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443") || isAddress || internal) {
    throw new UcpError(400, "invalid_profile_url", "the profile URL must be an https URL on a public host name");
  }
  return u;
}

function validate(url: string, host: string, doc: unknown): PlatformProfile {
  const d = doc as { ucp?: { version?: unknown; capabilities?: unknown }; keys?: unknown } | null;
  if (typeof d !== "object" || d === null || typeof d.ucp !== "object" || d.ucp === null || typeof d.ucp.version !== "string") {
    throw new UcpError(422, "profile_malformed", "the platform profile has no ucp.version");
  }
  const caps = typeof d.ucp.capabilities === "object" && d.ucp.capabilities !== null && !Array.isArray(d.ucp.capabilities) ? (d.ucp.capabilities as PlatformProfile["capabilities"]) : {};
  const keys = Array.isArray(d.keys) ? (d.keys.filter((k) => typeof k === "object" && k !== null) as Jwk[]) : [];
  return { url, host, version: d.ucp.version, capabilities: caps, keys, fetchedAt: Date.now() };
}

async function fetchProfile(url: string, deps: Deps): Promise<PlatformProfile> {
  const u = assertFetchable(url);
  let res: Response;
  try {
    res = await (deps.fetch ?? fetch)(u.href, { redirect: "manual", headers: { accept: "application/json" }, signal: AbortSignal.timeout(5000) });
  } catch {
    throw new UcpError(424, "profile_unreachable", "we could not fetch the platform profile");
  }
  if (res.status >= 300 && res.status < 400) throw new UcpError(424, "profile_unreachable", "the platform profile redirects, which UCP forbids");
  if (!res.ok) throw new UcpError(424, "profile_unreachable", `the platform profile answered HTTP ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new UcpError(422, "profile_malformed", "the platform profile is too large");
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new UcpError(422, "profile_malformed", "the platform profile isn't JSON");
  }
  return validate(url, u.host, doc);
}

/**
 * The platform's profile, cached for a few minutes. `refresh` asks for a new copy when a key we need isn't in the cached
 * one, but never more than once a minute per platform, so a stream of bad key ids can't make us fetch without limit.
 */
export async function platformProfile(url: string, deps: Deps, opts: { refresh?: boolean } = {}): Promise<PlatformProfile> {
  const hit = cache.get(url);
  const age = hit ? Date.now() - hit.fetchedAt : Infinity;
  if (hit && age < TTL_MS && !(opts.refresh && age >= REFRESH_FLOOR_MS)) return hit;
  const fresh = await fetchProfile(url, deps);
  cache.set(url, fresh);
  return fresh;
}

/** For tests: forget what was fetched. */
export function clearPlatformCache(): void {
  cache.clear();
}
