/**
 * HTTP Message Signatures (RFC 9421) as UCP uses them: ES256 (and ES384, Ed25519) keys from a profile's `keys[]`,
 * `Content-Digest` (RFC 9530, sha-256, over the raw body), and the closed set of components UCP requires a
 * signature to cover. Signatures are raw `r||s`, which is what WebCrypto produces and verifies.
 */

const enc = new TextEncoder();

export type SignatureFailure = "signature_missing" | "signature_invalid" | "key_not_found" | "digest_mismatch" | "algorithm_unsupported";

export type Verified = { ok: true; keyid: string } | { ok: false; code: SignatureFailure; why: string };

interface Component {
  name: string;
  /** the part after the name in `Signature-Input`, such as `;key="sig1"`. Unsupported here, so a signature that uses one is skipped. */
  params: string;
}

interface SignatureInput {
  label: string;
  components: Component[];
  /** the parameters as sent, which the signature base repeats verbatim: `("@method" ...);keyid="k"` */
  raw: string;
  keyid: string | null;
}

/** Splits at commas that are not inside quotes or parentheses. */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let cur = "";
  for (const ch of s) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === "(") depth++;
    else if (!quoted && ch === ")") depth--;
    if (ch === "," && !quoted && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function parseSignatureInput(header: string): SignatureInput[] {
  const out: SignatureInput[] = [];
  for (const member of splitTop(header)) {
    const m = /^([a-z*][a-z0-9_\-.*]*)=(\(([^)]*)\)(.*))$/i.exec(member);
    if (!m) continue;
    const components: Component[] = [];
    for (const item of (m[3] ?? "").matchAll(/"([^"]+)"((?:;[\w-]+(?:=(?:"[^"]*"|[^;\s]+))?)*)/g)) {
      components.push({ name: item[1]!, params: item[2] ?? "" });
    }
    const keyid = /;keyid="([^"]*)"/.exec(m[4] ?? "")?.[1] ?? null;
    out.push({ label: m[1]!, components, raw: m[2]!, keyid });
  }
  return out;
}

function fromBase64(s: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bin = atob(s);
    const out = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

const toBase64 = (bytes: ArrayBuffer | Uint8Array): string => {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s);
};

export function parseSignatures(header: string): Map<string, Uint8Array<ArrayBuffer>> {
  const out = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const member of splitTop(header)) {
    const m = /^([a-z*][a-z0-9_\-.*]*)=:([A-Za-z0-9+/=]*):$/i.exec(member);
    const bytes = m ? fromBase64(m[2]!) : null;
    if (m && bytes) out.set(m[1]!, bytes);
  }
  return out;
}

export async function contentDigest(body: Uint8Array): Promise<string> {
  return `sha-256=:${toBase64(await crypto.subtle.digest("SHA-256", body as BufferSource))}:`;
}

/** What a component's value is for the message being checked or built. */
export interface Message {
  method: string;
  url: URL;
  headers: Headers;
  /** set for responses */
  status?: number;
}

function valueOf(name: string, m: Message): string | null {
  switch (name) {
    case "@method":
      return m.method.toUpperCase();
    case "@authority":
      return m.url.host.toLowerCase();
    case "@path":
      return m.url.pathname;
    case "@query":
      return m.url.search || "?";
    case "@status":
      return m.status === undefined ? null : String(m.status);
    default: {
      if (name.startsWith("@")) return null; // a derived component we don't implement
      const v = m.headers.get(name);
      return v === null ? null : v.trim();
    }
  }
}

function signatureBase(components: Component[], paramsRaw: string, m: Message): string | null {
  const lines: string[] = [];
  for (const c of components) {
    if (c.params) return null;
    const v = valueOf(c.name, m);
    if (v === null) return null;
    lines.push(`"${c.name}": ${v}`);
  }
  lines.push(`"@signature-params": ${paramsRaw}`);
  return lines.join("\n");
}

/** Everything UCP says a request signature must cover: the target, the body, and these headers when present. */
function requiredComponents(m: Message, hasBody: boolean): string[] {
  const need = ["@method", "@authority", "@path"];
  if (m.url.search) need.push("@query");
  for (const h of ["ucp-agent", "signature-agent", "idempotency-key"]) if (m.headers.has(h)) need.push(h);
  if (hasBody) need.push("content-digest", "content-type");
  return need;
}

/** A JWK with the `kid` a JWK Set carries. */
export type Jwk = JsonWebKey & { kid?: string };

type KeyUse = { algorithm: { name: string; hash?: string }; import: { name: string; namedCurve?: string }; rawLength: number };

function algorithmFor(jwk: Jwk): KeyUse | null {
  if (jwk.kty === "EC" && jwk.crv === "P-256") return { import: { name: "ECDSA", namedCurve: "P-256" }, algorithm: { name: "ECDSA", hash: "SHA-256" }, rawLength: 64 };
  if (jwk.kty === "EC" && jwk.crv === "P-384") return { import: { name: "ECDSA", namedCurve: "P-384" }, algorithm: { name: "ECDSA", hash: "SHA-384" }, rawLength: 96 };
  if (jwk.kty === "OKP" && jwk.crv === "Ed25519") return { import: { name: "Ed25519" }, algorithm: { name: "Ed25519" }, rawLength: 64 };
  return null;
}

/** Keys meant for something other than signature checks (`use: enc`, or `key_ops` without verify) are not candidates. */
function usableForVerify(jwk: Jwk): boolean {
  if (jwk.use && jwk.use !== "sig") return false;
  if (jwk.key_ops && !jwk.key_ops.includes("verify")) return false;
  return true;
}

/**
 * Checks a request's signature against the signer's keys. Any one valid signature is enough; a signature that doesn't
 * cover what UCP requires counts as no signature at all. `code` says why the best attempt failed.
 */
export async function verifyRequest(req: Request, body: Uint8Array, keys: Jwk[]): Promise<Verified> {
  const sigHeader = req.headers.get("signature");
  const inputHeader = req.headers.get("signature-input");
  if (!sigHeader || !inputHeader) return { ok: false, code: "signature_missing", why: "the request has no Signature and Signature-Input headers" };

  const message: Message = { method: req.method, url: new URL(req.url), headers: req.headers };
  const inputs = parseSignatureInput(inputHeader);
  const signatures = parseSignatures(sigHeader);
  const hasBody = body.length > 0;
  let failure: Verified = { ok: false, code: "signature_missing", why: "no signature in the request could be used" };
  const note = (code: SignatureFailure, why: string) => {
    // Keep the most informative reason: a wrong digest or a bad signature beats "no usable signature"
    const rank = { signature_missing: 0, algorithm_unsupported: 1, key_not_found: 2, signature_invalid: 3, digest_mismatch: 4 } as const;
    if (failure.ok || rank[code] >= rank[(failure as { code: SignatureFailure }).code]) failure = { ok: false, code, why };
  };

  for (const input of inputs) {
    const sig = signatures.get(input.label);
    if (!sig) continue;
    const covered = new Set(input.components.map((c) => c.name));
    const missing = requiredComponents(message, hasBody).filter((n) => !covered.has(n));
    if (missing.length) {
      note("signature_invalid", `the signature does not cover ${missing.join(", ")}`);
      continue;
    }
    const jwk = keys.find((k) => k.kid === input.keyid && usableForVerify(k));
    if (!jwk) {
      note("key_not_found", `no key with kid "${input.keyid ?? ""}" in the platform profile`);
      continue;
    }
    const use = algorithmFor(jwk);
    if (!use) {
      note("algorithm_unsupported", "the key's type isn't supported; use ES256");
      continue;
    }
    if (hasBody && req.headers.get("content-digest") !== (await contentDigest(body))) {
      note("digest_mismatch", "the body does not match Content-Digest");
      continue;
    }
    const base = signatureBase(input.components, input.raw, message);
    if (base === null || sig.length !== use.rawLength) {
      note("signature_invalid", "the signature can't be checked as sent");
      continue;
    }
    try {
      const { kid: _kid, use: _use, key_ops: _ops, alg: _alg, ...material } = jwk;
      const key = await crypto.subtle.importKey("jwk", material, use.import, false, ["verify"]);
      if (await crypto.subtle.verify(use.algorithm, key, sig, enc.encode(base))) return { ok: true, keyid: input.keyid ?? "" };
      note("signature_invalid", `the signature does not verify for kid "${input.keyid ?? ""}"`);
    } catch {
      note("signature_invalid", "the key could not be used");
    }
  }
  return failure;
}

/** The business's own signing key. */
export interface SigningKey {
  kid: string;
  privateKey: CryptoKey;
}

/** Signs `components` of a message with `key`, returning the two headers to send. */
export async function signMessage(
  key: SigningKey,
  m: Message,
  names: string[],
  created: number = Math.floor(Date.now() / 1000),
): Promise<{ "signature-input": string; signature: string }> {
  const components = names.map((name) => ({ name, params: "" }));
  const raw = `(${names.map((n) => `"${n}"`).join(" ")});created=${created};keyid="${key.kid}"`;
  const base = signatureBase(components, raw, m);
  if (base === null) throw new Error("a component to sign has no value");
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key.privateKey, enc.encode(base));
  return { "signature-input": `sig1=${raw}`, signature: `sig1=:${toBase64(sig)}:` };
}
