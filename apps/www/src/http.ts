import { DomainError } from "@plantmeatree/shared";

export function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

export function apiError(status: number, error: string, description?: string, headers: HeadersInit = {}): Response {
  return json(description ? { error, error_description: description } : { error }, status, {
    "cache-control": "no-store",
    ...headers,
  });
}

export function fromDomainError(e: DomainError): Response {
  return apiError(e.status, e.code, e.message);
}

/* RFC 6750 challenges: errors go in WWW-Authenticate so OAuth clients handle them as they would anywhere. */

function quote(value: string): string {
  return `"${value.replace(/["\\]/g, "")}"`;
}

/**
 * The challenge goes in the header for OAuth clients, and again as a JSON body for agents that read bodies and not headers:
 * which of "sign in", "this token is no good" and "this token may not do that" it is, and what to ask for.
 */
function challenge(status: number, params: Record<string, string>, error: string, description: string): Response {
  const header = `Bearer ${Object.entries(params)
    .map(([k, v]) => `${k}=${quote(v)}`)
    .join(", ")}`;
  const { scope, resource_metadata } = params;
  const body = { error, error_description: description, ...(scope && { scope: scope.split(" ") }), ...(resource_metadata && { resource_metadata }) };
  return json(body, status, { "www-authenticate": header, "cache-control": "no-store" });
}

/** 401 with no error code: the request needs a token with these scopes. */
export function signInRequired(scopes: string[], resourceMetadata: string): Response {
  return challenge(
    401,
    { scope: scopes.join(" "), resource_metadata: resourceMetadata },
    "sign_in_required",
    scopes.length ? `this needs a signed-in account with these scopes: ${scopes.join(" ")}` : "this needs a signed-in account",
  );
}

/** 401 invalid_token: expired, revoked or otherwise unusable. The client gets a new one. */
export function invalidToken(description: string, resourceMetadata: string): Response {
  return challenge(401, { error: "invalid_token", error_description: description, resource_metadata: resourceMetadata }, "invalid_token", description);
}

/** 403 insufficient_scope, naming the scopes the request needs. */
export function insufficientScope(scopes: string[], resourceMetadata: string): Response {
  return challenge(
    403,
    { error: "insufficient_scope", scope: scopes.join(" "), resource_metadata: resourceMetadata },
    "insufficient_scope",
    `the access token lacks a scope this needs: ${scopes.join(" ")}`,
  );
}
