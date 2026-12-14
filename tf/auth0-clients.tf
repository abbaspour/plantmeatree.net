# The My Account API is a system API the tenant owns; its identifier uses the tenant's own domain even though the
# site reaches it through the custom domain. The website's Security tab (Auth0 Universal Components) calls it as
# the signed-in person to manage passkeys and other sign-in methods.
locals {
  my_account_audience = "https://${var.auth0_domain}/me/"
  my_account_scopes = [
    "create:me:authentication_methods",
    "read:me:authentication_methods",
    "update:me:authentication_methods",
    "delete:me:authentication_methods",
    "read:me:factors",
  ]
}

# --- The customer website (SPA) ------------------------------------------------------------

resource "auth0_client" "web" {
  name        = "plantmeatree web"
  description = "The plantmeatree.net single-page app"
  app_type    = "regular_web"

  is_first_party  = true
  oidc_conformant = true

  callbacks           = local.web_callbacks
  allowed_logout_urls = local.web_origins
  web_origins         = local.web_origins
  allowed_origins     = local.web_origins

  # Poppy browser join: the Auth0-hosted join sends the browser here to start a login
  initiate_login_uri = "https://${local.www_host}/login"

  grant_types = ["authorization_code", "refresh_token"]

  jwt_configuration {
    alg = "RS256"
  }

  refresh_token {
    rotation_type                = "rotating"
    expiration_type              = "expiring"
    token_lifetime               = 2592000
    idle_token_lifetime          = 1296000
    infinite_token_lifetime      = false
    infinite_idle_token_lifetime = false
    leeway                       = 10

    # One refresh token also serves the My Account API (multi-resource refresh token), so the Security tab
    # gets its own access token silently, without sending the person back to sign in.
    policies {
      audience = local.my_account_audience
      scope    = local.my_account_scopes
    }
  }

  # Guests browse and fill a cart under an anonymous session (early access)
  anonymous_sessions {
    active = true
  }

  # Create clients only after enable_client_connections is false, or Auth0 enables them on every connection
  depends_on = [auth0_tenant.this]
}

resource "auth0_client_credentials" "web" {
  client_id             = auth0_client.web.id
  authentication_method = "none"
}

# --- jwt-io: a throwaway native client for trying Auth0 login and the custom domain -------------------------------
# Sign in at https://jwt.io (the debugger's "Sign in with Auth0" tab) or paste an /authorize URL. It is
# first-party, so there is no consent screen, and it only reaches the customer connections.

resource "auth0_client" "jwt_io" {
  name        = "jwt-io"
  description = "Dummy native app for testing login and the custom domain. Callback is https://jwt.io."
  app_type    = "native"

  is_first_party  = true
  oidc_conformant = true

  callbacks = ["https://jwt.io", "http://localhost:1980/callback"]

  # jwt.io reads the tokens from the URL fragment, so it needs the implicit grant
  grant_types = ["authorization_code", "implicit", "refresh_token"]

  jwt_configuration {
    alg = "RS256"
  }

  refresh_token {
    rotation_type   = "rotating"
    expiration_type = "expiring"
    token_lifetime  = 86400
    leeway          = 10
  }

  # Create clients only after enable_client_connections is false, or Auth0 enables them on every connection
  depends_on = [auth0_tenant.this]
}

# --- The admin site (later) ----------------------------------------------------------------

resource "auth0_client" "admin" {
  name        = "plantmeatree admin"
  description = "Store administration. Admin connection only."
  app_type    = "spa"

  is_first_party  = true
  oidc_conformant = true

  callbacks           = ["https://${local.admin_host}/", "https://${local.admin_host}/auth/callback"]
  allowed_logout_urls = ["https://${local.admin_host}"]
  web_origins         = ["https://${local.admin_host}"]
  allowed_origins     = ["https://${local.admin_host}"]

  grant_types = ["authorization_code", "refresh_token"]

  jwt_configuration {
    alg = "RS256"
  }

  refresh_token {
    rotation_type                = "rotating"
    expiration_type              = "expiring"
    token_lifetime               = 604800
    idle_token_lifetime          = 86400
    infinite_token_lifetime      = false
    infinite_idle_token_lifetime = false
    leeway                       = 10
  }

  # Create clients only after enable_client_connections is false, or Auth0 enables them on every connection
  depends_on = [auth0_tenant.this]
}

# --- Machine client used only by the link-by-verified-email Action -------------------------

resource "auth0_client" "account_linker" {
  name        = "plantmeatree account linker"
  description = "Used by the link-by-verified-email Action. Can only read and update users."
  app_type    = "non_interactive"

  is_first_party = true
  grant_types    = ["client_credentials"]

  jwt_configuration {
    alg = "RS256"
  }
}

resource "auth0_client_credentials" "account_linker" {
  client_id             = auth0_client.account_linker.client_id
  authentication_method = "client_secret_post"
}

resource "auth0_client_grant" "account_linker_mgmt" {
  client_id = auth0_client.account_linker.client_id
  audience  = local.mgmt_audience
  scopes    = ["read:users", "update:users"]
}

# --- The MCP server: a shim over the Store API ------------------------------------------------
# Every MCP tool is a Store API call made as the same person. The Store API is the one place the rules live.

# The MCP server's Custom API client. Its identifier links it to the MCP API (`resource_server_identifier` is the audience of
# the tokens it receives), so Auth0 lets it exchange a person's MCP token for a Store API token on their behalf: On-Behalf-Of
# token exchange (RFC 8693). The new token keeps the person's `sub` and names this client, then the client the person used, in
# `act`. The Worker holds the secret (MCP_OBO_CLIENT_SECRET).
resource "auth0_client" "mcp_obo" {
  name                       = "plantmeatree MCP (token exchange)"
  description                = "The MCP server calling the Store API on a person's behalf"
  app_type                   = "resource_server"
  resource_server_identifier = auth0_resource_server.mcp.identifier

  is_first_party  = true
  oidc_conformant = true

  token_exchange {
    allow_any_profile_of_type = ["on_behalf_of_token_exchange"]
  }

  depends_on = [auth0_tenant.this]
}

resource "auth0_client_credentials" "mcp_obo" {
  client_id             = auth0_client.mcp_obo.id
  authentication_method = "client_secret_post"
}

# Starts Auth0 anonymous sessions for chats that haven't signed in: the guest's Store API token is their cart_token. A
# confidential client, so only the Worker (MCP_GUEST_CLIENT_SECRET) starts them. It has no callbacks: nobody signs in with it.
resource "auth0_client" "mcp_guest" {
  name        = "plantmeatree MCP guests"
  description = "Anonymous sessions for MCP chats that haven't signed in"
  app_type    = "regular_web"

  is_first_party  = true
  oidc_conformant = true

  anonymous_sessions {
    active = true
  }

  depends_on = [auth0_tenant.this]
}

resource "auth0_client_credentials" "mcp_guest" {
  client_id             = auth0_client.mcp_guest.id
  authentication_method = "client_secret_post"
}

# --- Grants: what each client may ask the Store and MCP APIs for ---------------------------

locals {
  store_user_scopes = ["cart:write", "orders:read", "orders:write", "history:read", "poppy:browser-sign-in"]
  mcp_user_scopes   = ["cart:write", "orders:read", "orders:write", "history:read"]
}

resource "auth0_client_grant" "web_store_user" {
  client_id    = auth0_client.web.client_id
  audience     = auth0_resource_server.store.identifier
  subject_type = "user"
  scopes       = local.store_user_scopes

  depends_on = [auth0_resource_server_scopes.store]
}

# The Store API is the tenant default audience, so any login without an audience is for it. Without a grant
# Auth0 refuses the login with access_denied.
resource "auth0_client_grant" "jwt_io_store_user" {
  client_id    = auth0_client.jwt_io.client_id
  audience     = auth0_resource_server.store.identifier
  subject_type = "user"
  scopes       = ["cart:write", "orders:read"]

  depends_on = [auth0_resource_server_scopes.store]
}

resource "auth0_client_grant" "web_my_account" {
  client_id    = auth0_client.web.client_id
  audience     = local.my_account_audience
  subject_type = "user"
  scopes       = local.my_account_scopes
}

resource "auth0_client_grant" "web_store_anonymous" {
  client_id    = auth0_client.web.client_id
  audience     = auth0_resource_server.store.identifier
  subject_type = "anonymous_user"
  scopes       = ["cart:write"]

  depends_on = [auth0_resource_server_scopes.store]
}

# User-delegated access for the exchange: the MCP API's scopes, on the Store API. The MCP server asks for only the ones the
# person's MCP token carries. The Store API skips consent for first-party clients, and the person consented to the MCP client.
resource "auth0_client_grant" "mcp_obo_store_user" {
  client_id    = auth0_client.mcp_obo.client_id
  audience     = auth0_resource_server.store.identifier
  subject_type = "user"
  scopes       = local.mcp_user_scopes

  depends_on = [auth0_resource_server_scopes.store]
}

# A guest chat may use its own cart, as a website guest may
resource "auth0_client_grant" "mcp_guest_store_anonymous" {
  client_id    = auth0_client.mcp_guest.client_id
  audience     = auth0_resource_server.store.identifier
  subject_type = "anonymous_user"
  scopes       = ["cart:write"]

  depends_on = [auth0_resource_server_scopes.store]
}

resource "auth0_client_grant" "admin_admin_api" {
  client_id    = auth0_client.admin.client_id
  audience     = auth0_resource_server.admin.identifier
  subject_type = "user"
  scopes       = ["products:write", "orders:manage"]

  depends_on = [auth0_resource_server_scopes.admin]
}

# Third-party agents (CIMD or DCR clients) get these by default. The person still consents.
resource "auth0_client_grant" "agents_store" {
  default_for  = "third_party_clients"
  audience     = auth0_resource_server.store.identifier
  subject_type = "user"
  scopes       = concat(local.store_user_scopes, ["dev.ucp.shopping.checkout:manage", "dev.ucp.shopping.order:read"])

  depends_on = [auth0_resource_server_scopes.store]
}

resource "auth0_client_grant" "agents_mcp" {
  default_for  = "third_party_clients"
  audience     = auth0_resource_server.mcp.identifier
  subject_type = "user"
  scopes       = local.mcp_user_scopes

  depends_on = [auth0_resource_server_scopes.mcp]
}

# The grant used to be conditional (count); keep the state address from changing
moved {
  from = auth0_client_grant.web_store_anonymous[0]
  to   = auth0_client_grant.web_store_anonymous
}
