import { readRequestBody } from "@modelcontextprotocol/server";
import type { Auth } from "../app-context.js";
import { insufficientScope, signInRequired } from "../http.js";
import { accountToolScopes } from "./access.js";

const MAX_BODY = 1_000_000;

/**
 * Browsing needs no account, but some tools do. A host only starts the sign-in flow when it gets an HTTP 401 with a
 * `WWW-Authenticate` challenge, so a call to an account tool with no token is answered here, before it reaches the
 * tool. Everything else (including `initialize` and `tools/list`) passes, so a person can start using the store without
 * signing in. Returns the response to send, or null to carry on.
 */
export async function gateAccountTools(req: Request, auth: Auth | null, resourceMetadata: string): Promise<Response | null> {
  if (req.method !== "POST") return null;
  const body = await readRequestBody(req.clone(), MAX_BODY);
  if (body.tooLarge) return new Response("request body too large", { status: 413 });

  let parsed: unknown;
  try {
    parsed = JSON.parse(body.text);
  } catch {
    return null; // not JSON: the transport answers with the right protocol error
  }

  for (const message of Array.isArray(parsed) ? parsed : [parsed]) {
    const m = message as { method?: unknown; params?: { name?: unknown } } | null;
    if (m?.method !== "tools/call" || typeof m.params?.name !== "string") continue;
    const scopes = accountToolScopes(m.params.name);
    if (!scopes) continue;
    // An Auth0 guest token is not an account
    if (!auth || auth.anonymous) return signInRequired([...scopes], resourceMetadata);
    if (!scopes.every((s) => auth.scopes.includes(s))) return insufficientScope([...scopes], resourceMetadata);
  }
  return null;
}
