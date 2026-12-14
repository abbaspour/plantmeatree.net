# --- Google (Gemini, AI Mode in Search) as a UCP platform: ucp-tenant-setup.md, sections 5 and 6 --------------------
# One third-party application that Google holds the client ID and secret of. Google links accounts with the
# authorization code flow (no audience: the tenant default is the Store API) and, with Streamlined Linking, by posting a
# Google ID token to /oauth/token. Guest checkout uses this application's own client-credentials token.
# Skipped until google_ucp_project_id is set: Google's callbacks are built from it.

locals {
  gemini_enabled = var.google_ucp_project_id != ""
  gemini_callbacks = [
    "https://oauth-redirect.googleusercontent.com/r/${var.google_ucp_project_id}",
    "https://oauth-redirect-sandbox.googleusercontent.com/r/${var.google_ucp_project_id}",
  ]
  ucp_scopes = ["dev.ucp.shopping.checkout:manage", "dev.ucp.shopping.order:read"]
}

resource "auth0_client" "gemini" {
  count = local.gemini_enabled ? 1 : 0

  name        = "Google (Gemini)"
  description = "Google's UCP agents (Gemini, AI Mode in Search): account linking and guest checkout"
  app_type    = "regular_web"

  is_first_party            = false
  third_party_security_mode = "strict"
  oidc_conformant           = true

  callbacks = local.gemini_callbacks
  # Auth0's open-redirect protection blocks Google's callback on errors; these callbacks are Google's own
  redirection_policy = "allow_always"

  grant_types = ["authorization_code", "refresh_token", "client_credentials"]

  jwt_configuration {
    alg = "RS256"
  }

  # Google keeps one refresh token per linked account and calls from many backends at once, so a rotating token would
  # trip reuse detection. Auth0 requires third-party refresh tokens to expire: a year at most, and 90 days unused,
  # after which the shopper links again. The shopper (or we) can revoke it any time.
  refresh_token {
    rotation_type                = "non-rotating"
    expiration_type              = "expiring"
    token_lifetime               = 31536000
    idle_token_lifetime          = 7776000
    infinite_token_lifetime      = false
    infinite_idle_token_lifetime = false
    leeway                       = 0
  }

  # Streamlined Linking (early access): Google posts an ID token to /oauth/token with intent=check|get|create.
  # The Google connection accepts that token's audience (var.google_ucp_client_id, auth0-connections.tf).
  google_account_linking {
    allow_streamlined_linking = true
  }

  # Create clients only after enable_client_connections is false, or Auth0 enables them on every connection
  depends_on = [auth0_tenant.this]
}

# Google sends only HTTP Basic at the token endpoint
resource "auth0_client_credentials" "gemini" {
  count = local.gemini_enabled ? 1 : 0

  client_id             = auth0_client.gemini[0].client_id
  authentication_method = "client_secret_basic"
}

# Linked accounts: the shopper consents to these on the consent screen (scope descriptions, auth0-apis.tf)
resource "auth0_client_grant" "gemini_store_user" {
  count = local.gemini_enabled ? 1 : 0

  client_id    = auth0_client.gemini[0].client_id
  audience     = auth0_resource_server.store.identifier
  subject_type = "user"
  scopes       = local.ucp_scopes

  depends_on = [auth0_resource_server_scopes.store]
}

# Guest checkout: Google's own token, no shopper. The Worker treats it as a guest, never as an account
# (apps/www/src/auth.ts, readBearer).
resource "auth0_client_grant" "gemini_store_client" {
  count = local.gemini_enabled ? 1 : 0

  client_id    = auth0_client.gemini[0].client_id
  audience     = auth0_resource_server.store.identifier
  subject_type = "client"
  scopes       = local.ucp_scopes

  depends_on = [auth0_resource_server_scopes.store]
}
