import { type OAuthMetadata, oauthMetadataResponse } from "@modelcontextprotocol/server";
import { SCOPES } from "@plantmeatree/shared";
import type { Deps } from "../deps.js";
import type { Env } from "../env.js";
import { UCP_SCOPES } from "../ucp/profile.js";
import { MCP_SCOPES } from "./access.js";

/** What an MCP client needs to find Auth0: where to log in, how to register, which flows work. */
function authorizationServer(env: Env): OAuthMetadata {
  const issuer = env.AUTH_ISSUER; // ends with a slash
  return {
    issuer,
    authorization_endpoint: `${issuer}authorize`,
    token_endpoint: `${issuer}oauth/token`,
    registration_endpoint: `${issuer}oidc/register`,
    jwks_uri: `${issuer}.well-known/jwks.json`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "private_key_jwt"],
    scopes_supported: [...MCP_SCOPES, "openid", "profile", "email", "offline_access"],
    // clients can identify themselves with a URL instead of registering (CIMD)
    client_id_metadata_document_supported: true,
  } as OAuthMetadata;
}

/**
 * `/.well-known/oauth-authorization-server` on the shop's own domain: Auth0's document, passed through unchanged
 * (status, body and headers). Google's UCP agents read the authorization server metadata from the domain that holds
 * the UCP profile instead of from Auth0's, so for now we serve Auth0's copy here. Passing it through keeps it exact:
 * the UCP scopes, `client_secret_basic` and anything Auth0 adds later. `authorizationServer()` above is no longer
 * served at this path (it still feeds the protected-resource documents); remove this pass-through once Google reads
 * the Auth0 domain's metadata (ucp-tenant-setup.md, section 2).
 */
export async function authorizationServerPassThrough(env: Env, deps: Deps): Promise<Response> {
  const url = new URL(".well-known/oauth-authorization-server", env.AUTH_ISSUER);
  try {
    const res = await (deps.fetch ?? fetch)(url.href, { headers: { accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(5000) });
    return new Response(res.body, res);
  } catch {
    return new Response(JSON.stringify({ error: "temporarily_unavailable", error_description: "the authorization server's metadata could not be fetched" }), {
      status: 502,
      headers: { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" },
    });
  }
}

/**
 * The OAuth discovery documents (RFC 9728). `/mcp` and the website's API are separate resources with separate
 * audiences, so each has its own. Returns undefined for any other path.
 */
export function discoveryResponse(request: Request, env: Env): Response | Promise<Response> | undefined {
  const oauthMetadata = authorizationServer(env);
  const mcp = oauthMetadataResponse(request, {
    oauthMetadata,
    resourceServerUrl: new URL(`${env.ORIGIN}/mcp`),
    scopesSupported: [...MCP_SCOPES],
    resourceName: "plantmeatree store (MCP)",
  });
  if (mcp) return mcp;

  const api = oauthMetadataResponse(request, {
    oauthMetadata,
    resourceServerUrl: new URL(env.ORIGIN),
    scopesSupported: [SCOPES.cartWrite, SCOPES.ordersRead, SCOPES.ordersWrite, SCOPES.historyRead, UCP_SCOPES.checkoutManage, UCP_SCOPES.orderRead],
    resourceName: "plantmeatree store",
  });
  return api && exactResource(api, env.API_AUDIENCE);
}

/**
 * The SDK writes the resource as a normalised URL (`https://host/`), but the audience Auth0 puts in tokens is the
 * identifier exactly as configured (`https://host`). A client that compares the two, as RFC 9728 clients do, would
 * reject the mismatch, so the document must say the audience character for character.
 */
async function exactResource(res: Response, audience: string): Promise<Response> {
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !type.includes("json")) return res;
  const doc = (await res.json()) as { resource?: string };
  if (doc.resource) doc.resource = audience;
  return new Response(JSON.stringify(doc), { status: res.status, headers: res.headers });
}
