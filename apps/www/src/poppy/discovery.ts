import type { Env } from "../env.js";
import { BROWSER_SIGN_IN, OFFERED_SCOPES } from "./scopes.js";

export const PROTOCOL_VERSION = "1.0";

/** The Auth0-hosted browser join (§6), which ends in a login at the website. Undefined until the website's client id is known. */
export function browserSessionEndpoint(env: Env): string | undefined {
  if (!env.WEB_CLIENT_ID) return undefined;
  return `${new URL(env.AUTH_ISSUER).origin}/poppy/${encodeURIComponent(env.WEB_CLIENT_ID)}/browser-session`;
}

/**
 * GET /.well-known/poppy.json (§3). `organization.domain` is the host that serves it (§3.1): the website, not the apex, which
 * only redirects here. The issuer is found from the protected resource metadata, so `auth.issuer` isn't repeated.
 */
export function poppyJson(env: Env): Record<string, unknown> {
  const origin = env.ORIGIN;
  const scopes: Record<string, string> = Object.fromEntries(Object.entries(OFFERED_SCOPES).map(([name, s]) => [name, s.description]));
  const joinEndpoint = browserSessionEndpoint(env);
  if (joinEndpoint) scopes[BROWSER_SIGN_IN.name] = BROWSER_SIGN_IN.description;

  const doc: Record<string, unknown> = {
    protocol_version: PROTOCOL_VERSION,
    organization: { name: env.BUSINESS_NAME, domain: new URL(origin).host.toLowerCase() },
    apis: [
      {
        type: "openapi",
        url: `${origin}/openapi.json`,
        description: "Trees to plant, a cart for the Session, checkout (the person pays on a Stripe page), and, signed in, orders and history",
      },
      {
        type: "mcp",
        url: `${origin}/mcp`,
        description: "The same store as tools, with screens for chat apps: search trees, cart, checkout, orders",
      },
    ],
    auth: {
      scopes,
      scope_hints: Object.fromEntries(Object.entries(OFFERED_SCOPES).map(([name, s]) => [name, s.hints])),
    },
    tasks: { endpoint: `${origin}/poppy/tasks` },
    // UCP is the purchase mechanism for agents that speak it; the profile is at /.well-known/ucp on this same host
    extensions: { ucp: [{ version: "1" }] },
  };
  // §6: the browser joins through Auth0's endpoint, which ends in a login to the website. The website applies the agent's
  // scopes rather than treating the join as the account's full access.
  if (joinEndpoint) doc.web = { browser_session_endpoint: joinEndpoint, unscoped: false };
  return doc;
}
