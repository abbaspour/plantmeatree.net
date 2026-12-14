/** Build-time settings. `make -C apps config` writes them to apps/web/.env.local from the Terraform outputs. */
const env = import.meta.env;

export const config = {
  /** The Auth0 custom domain (not the tenant's own domain): tokens are issued by it and the API checks that. */
  auth0Domain: (env.VITE_AUTH0_DOMAIN as string | undefined) ?? "",
  clientId: (env.VITE_AUTH0_CLIENT_ID as string | undefined) ?? "",
  /** The Store API identifier: the access token's audience */
  audience: (env.VITE_API_AUDIENCE as string | undefined) ?? "https://www.plantmeatree.net",
};

export const isConfigured = Boolean(config.auth0Domain && config.clientId);

/** What a signed-in visitor asks the Store API for. A guest asks for `cart:write` only. */
export const USER_SCOPE = "openid profile email offline_access cart:write orders:read history:read";
export const GUEST_SCOPE = "cart:write";
