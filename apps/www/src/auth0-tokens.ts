import type { Env } from "./env.js";

/** A token Auth0 issued us, as its token endpoint describes it. */
export interface IssuedToken {
  accessToken: string;
  /** seconds */
  expiresIn: number;
}

/**
 * The two kinds of Store API token the MCP server asks Auth0 for. Production talks to Auth0 (`auth0TokenService`); tests pass a
 * fake that signs tokens with the test key.
 */
export interface TokenService {
  /**
   * On-Behalf-Of token exchange (RFC 8693): a Store API token for the person behind `subjectToken`, an access token for the MCP
   * server. The new token keeps the person's `sub` and names the MCP server, then the client they used, in `act`.
   */
  onBehalfOf(subjectToken: string, scope: string): Promise<IssuedToken>;
  /** A new Auth0 anonymous session for the Store API: a guest token (`sub` `anon@…`), for a chat that hasn't signed in. */
  anonymousSession(scope: string): Promise<IssuedToken>;
}

/** Auth0 refused, or couldn't be reached. `code` is Auth0's OAuth error, or one of ours (`not_configured`, `unreachable`). */
export class TokenServiceError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }

  /** The person's token can't be used any more (expired, revoked, consent withdrawn): they sign in again. Anything else is ours. */
  get needsSignIn(): boolean {
    return ["invalid_grant", "access_denied", "consent_required", "login_required", "interaction_required"].includes(this.code);
  }
}

const TOKEN_EXCHANGE = "urn:ietf:params:oauth:grant-type:token-exchange";
const ACCESS_TOKEN = "urn:ietf:params:oauth:token-type:access_token";

/**
 * Auth0's token endpoints, on the custom domain. The exchange uses the MCP server's Custom API client (app type
 * `resource_server`, linked to the MCP API, with `on_behalf_of_token_exchange` allowed and a user-delegated grant on the Store
 * API). Guests use a separate confidential client that may start anonymous sessions for the Store API. See tf/auth0-clients.tf.
 */
export function auth0TokenService(env: Env, fetchImpl: typeof fetch = fetch): TokenService {
  async function post(path: string, body: Record<string, string>): Promise<IssuedToken> {
    let res: Response;
    try {
      res = await fetchImpl(new URL(path, env.AUTH_ISSUER), {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
      });
    } catch (e) {
      throw new TokenServiceError("unreachable", `Auth0 can't be reached: ${e instanceof Error ? e.message : String(e)}`);
    }
    const json = (await res.json().catch(() => ({}))) as { access_token?: unknown; expires_in?: unknown; error?: unknown; error_description?: unknown };
    if (!res.ok || typeof json.access_token !== "string") {
      const code = typeof json.error === "string" ? json.error : "server_error";
      throw new TokenServiceError(code, typeof json.error_description === "string" ? json.error_description : `Auth0 answered ${res.status}`, res.status);
    }
    return { accessToken: json.access_token, expiresIn: typeof json.expires_in === "number" ? json.expires_in : 300 };
  }

  return {
    async onBehalfOf(subjectToken, scope) {
      if (!env.MCP_OBO_CLIENT_ID || !env.MCP_OBO_CLIENT_SECRET) throw new TokenServiceError("not_configured", "MCP_OBO_CLIENT_ID and MCP_OBO_CLIENT_SECRET aren't set");
      return post("oauth/token", {
        grant_type: TOKEN_EXCHANGE,
        client_id: env.MCP_OBO_CLIENT_ID,
        client_secret: env.MCP_OBO_CLIENT_SECRET,
        subject_token: subjectToken,
        subject_token_type: ACCESS_TOKEN,
        requested_token_type: ACCESS_TOKEN,
        audience: env.API_AUDIENCE,
        scope,
      });
    },
    async anonymousSession(scope) {
      if (!env.MCP_GUEST_CLIENT_ID || !env.MCP_GUEST_CLIENT_SECRET) throw new TokenServiceError("not_configured", "MCP_GUEST_CLIENT_ID and MCP_GUEST_CLIENT_SECRET aren't set");
      return post("anonymous/token", { client_id: env.MCP_GUEST_CLIENT_ID, client_secret: env.MCP_GUEST_CLIENT_SECRET, audience: env.API_AUDIENCE, scope });
    },
  };
}
