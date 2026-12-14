# Post-login order matters. Linking runs before anything that reads the user, so every later
# Action (and the tokens) see the final primary user:
#   admin-guard -> link-by-verified-email -> link-anonymous -> profile-claims
#   -> poppy-refresh-token (must be last; also gives UCP platforms such as Google their refresh token)
# There is no agent-guard: customers have no MFA or other prompt that an agent's browser join could trip over.

resource "auth0_action" "admin_guard" {
  name    = "admin-guard"
  runtime = "node22"
  deploy  = true
  code    = file("${path.module}/actions/admin-guard.js")

  supported_triggers {
    id      = "post-login"
    version = "v3"
  }

  secrets {
    name  = "ADMIN_CLIENT_ID"
    value = auth0_client.admin.client_id
  }
}

resource "auth0_action" "link_by_verified_email" {
  name    = "link-by-verified-email"
  runtime = "node22"
  deploy  = true
  code    = file("${path.module}/actions/link-by-verified-email.js")

  supported_triggers {
    id      = "post-login"
    version = "v3"
  }

  # The canonical tenant domain, not auth.plantmeatree.net: the Action calls the Management API
  secrets {
    name  = "LINKER_DOMAIN"
    value = var.auth0_domain
  }
  secrets {
    name  = "LINKER_CLIENT_ID"
    value = auth0_client.account_linker.client_id
  }
  secrets {
    name  = "LINKER_CLIENT_SECRET"
    value = auth0_client_credentials.account_linker.client_secret
  }

  depends_on = [auth0_client_grant.account_linker_mgmt]
}

resource "auth0_action" "link_anonymous" {
  name    = "link-anonymous"
  runtime = "node22"
  deploy  = true
  code    = file("${path.module}/actions/link-anonymous.js")

  supported_triggers {
    id      = "post-login"
    version = "v3"
  }
}

resource "auth0_action" "profile_claims" {
  name    = "profile-claims"
  runtime = "node22"
  deploy  = true
  code    = file("${path.module}/actions/profile-claims.js")

  supported_triggers {
    id      = "post-login"
    version = "v3"
  }
}

resource "auth0_action" "poppy_refresh_token" {
  name    = "poppy-refresh-token"
  runtime = "node22"
  deploy  = true
  code    = file("${path.module}/actions/poppy-refresh-token.js")

  supported_triggers {
    id      = "post-login"
    version = "v3"
  }

  secrets {
    name  = "POPPY_APIS"
    value = "${local.store_audience},${local.mcp_audience}"
  }
  # UCP platforms that don't ask for offline_access but need a refresh token, and the UCP API they sign in to
  secrets {
    name  = "UCP_CLIENTS"
    value = join(",", auth0_client.gemini[*].client_id)
  }
  secrets {
    name  = "UCP_API"
    value = local.store_audience
  }
}

resource "auth0_trigger_actions" "post_login" {
  trigger = "post-login"

  actions {
    id           = auth0_action.admin_guard.id
    display_name = auth0_action.admin_guard.name
  }
  actions {
    id           = auth0_action.link_by_verified_email.id
    display_name = auth0_action.link_by_verified_email.name
  }
  actions {
    id           = auth0_action.link_anonymous.id
    display_name = auth0_action.link_anonymous.name
  }
  actions {
    id           = auth0_action.profile_claims.id
    display_name = auth0_action.profile_claims.name
  }
  actions {
    id           = auth0_action.poppy_refresh_token.id
    display_name = auth0_action.poppy_refresh_token.name
  }
}
