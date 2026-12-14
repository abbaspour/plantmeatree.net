/** Bindings and settings. Secrets come from `wrangler secret put` (see `make secrets`); vars from wrangler.jsonc. */
export interface Env {
  DB: D1Database;
  IMAGES: R2Bucket;
  /** small caches with a lifetime: Poppy Session JWT ids already used. Optional; without it, replays aren't checked. */
  CACHE?: KVNamespace;
  /** Workers Static Assets: the React SPA. Absent in tests. */
  ASSETS?: Fetcher;

  /** https://www.plantmeatree.net, no trailing slash */
  ORIGIN: string;
  /** where the R2 bucket's photos are public, https://img.plantmeatree.net. Unset (local dev): the Worker serves them at /images/*. */
  IMAGES_ORIGIN?: string;
  /** the Auth0 custom domain issuer, with trailing slash: https://auth.plantmeatree.net/ */
  AUTH_ISSUER: string;
  /** the Store API's audience, https://www.plantmeatree.net */
  API_AUDIENCE: string;
  /** the MCP server's audience (its URL), https://www.plantmeatree.net/mcp. Defaults to ORIGIN + "/mcp". */
  MCP_AUDIENCE?: string;
  /**
   * The MCP server's Custom API client (app type `resource_server`, linked to the MCP API): it exchanges an MCP token for a
   * Store API token on the person's behalf (On-Behalf-Of token exchange). The secret is a Worker secret. Unset: signed-in MCP
   * tools that need the Store API fail, and say so.
   */
  MCP_OBO_CLIENT_ID?: string;
  MCP_OBO_CLIENT_SECRET?: string;
  /** The confidential client that starts Auth0 anonymous sessions for MCP guests (a chat that hasn't signed in). Unset: no guest cart. */
  MCP_GUEST_CLIENT_ID?: string;
  MCP_GUEST_CLIENT_SECRET?: string;
  /** "true" only in local development (`make dev`): lets us fetch a Personal Agent's metadata over http from loopback, so the kit's validator can run. */
  DEV_ALLOW_HTTP?: string;
  /** "true" turns on `/echo`, which shows a caller what the store makes of their request. Turn it off before launch. */
  ECHO_ENABLED?: string;
  /** the website's Auth0 client id: where an agent's browser join ends up (Poppy `web.browser_session_endpoint`). Unset: no join is offered. */
  WEB_CLIENT_ID?: string;
  /** "plantmeatree <orders@plantmeatree.net>" */
  EMAIL_FROM: string;
  BUSINESS_NAME: string;
  /** shown on tax invoices */
  BUSINESS_ABN: string;

  STRIPE_SECRET_KEY: string;
  STRIPE_WEBHOOK_SECRET: string;
  RESEND_API_KEY: string;
  /** signs order links for guests and cart tokens */
  ORDER_LINK_SECRET: string;
  /** salts the IP hash stored with each interaction */
  IP_HASH_SALT: string;
  /** the business's UCP signing key: an ES256 private JWK as JSON (see scripts/ucp-key.sh). Unset: nothing is signed. */
  UCP_SIGNING_KEY?: string;
}
