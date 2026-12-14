import { calculateJwkThumbprint } from "jose";
import type { Env } from "../env.js";
import type { SigningKey } from "./httpsig.js";

export interface BusinessKey extends SigningKey {
  /** what goes in the profile's `keys[]`: no private part */
  publicJwk: JsonWebKey;
}

const loaded = new Map<string, Promise<BusinessKey | null>>();

/**
 * The business's signing key, from the `UCP_SIGNING_KEY` secret (an ES256 private JWK as JSON; made by
 * `scripts/ucp-key.sh`). Without it the profile has no keys and nothing is signed. The `kid` is the RFC 7638
 * thumbprint, so it never needs to be configured.
 */
export function businessKey(env: Env): Promise<BusinessKey | null> {
  const secret = env.UCP_SIGNING_KEY;
  if (!secret) return Promise.resolve(null);
  let p = loaded.get(secret);
  if (!p) {
    p = (async () => {
      try {
        const jwk = JSON.parse(secret) as JsonWebKey;
        if (jwk.kty !== "EC" || jwk.crv !== "P-256" || !jwk.d) throw new Error("UCP_SIGNING_KEY must be an ES256 private JWK");
        const kid = await calculateJwkThumbprint({ kty: "EC", crv: "P-256", x: jwk.x!, y: jwk.y! } as never);
        const privateKey = await crypto.subtle.importKey("jwk", { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
        return { kid, privateKey, publicJwk: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, kid, use: "sig", alg: "ES256" } };
      } catch (e) {
        console.error("UCP signing key unusable", e instanceof Error ? e.message : e);
        return null;
      }
    })();
    loaded.set(secret, p);
  }
  return p;
}
