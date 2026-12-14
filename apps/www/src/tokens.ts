/** HMAC helpers for links we hand out: guest order links and (later) MCP cart tokens. */

const enc = new TextEncoder();

function b64url(bytes: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unb64url(s: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
    const out = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function hmacKey(secret: string, usage: "sign" | "verify"): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

/** `purpose` keeps a token for one use from working for another. */
export async function signToken(secret: string, purpose: string, subject: string): Promise<string> {
  const mac = await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), enc.encode(`${purpose}:${subject}`));
  return b64url(mac);
}

/** Constant-time check, through WebCrypto's verify. */
export async function verifyToken(secret: string, purpose: string, subject: string, token: string): Promise<boolean> {
  const sig = unb64url(token);
  if (!sig) return false;
  return crypto.subtle.verify("HMAC", await hmacKey(secret, "verify"), sig, enc.encode(`${purpose}:${subject}`));
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
