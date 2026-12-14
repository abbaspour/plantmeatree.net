/**
 * Where to send someone after sign-in. It comes from the URL, so it can be forged: only a path on this site
 * is allowed. `//evil.example`, `/\evil.example`, `https://evil.example` and `/.//evil.example` (which the URL
 * parser normalises to `//evil.example`) are all refused.
 */
export function safeReturnTo(raw: string | null | undefined, fallback = "/"): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return fallback;
  try {
    const u = new URL(raw, "https://site.invalid");
    if (u.origin !== "https://site.invalid") return fallback;
    const path = u.pathname + u.search + u.hash;
    // Dot segments can leave a leading "//" behind ("/.//evil.example"), which a router reads as another site
    return path.startsWith("//") ? fallback : path;
  } catch {
    return fallback;
  }
}
