# --- Store API: the website, UCP and Poppy all use this audience ---------------------------

resource "auth0_resource_server" "store" {
  name       = "Store UCP API"
  identifier = local.store_audience

  # Auth0 allows dev.ucp.* scopes only on the tenant's single UCP resource server. UCP platforms
  # send no audience, so Auth0 uses the tenant default audience, which is this API (auth0-tenant.tf).
  type = "universal_commerce_protocol_server"

  signing_alg = "RS256"
  # Short-lived, as ucp-tenant-setup.md asks for UCP. The website and agents refresh silently.
  token_lifetime                                  = 300
  token_lifetime_for_web                          = 300
  allow_offline_access                            = true
  skip_consent_for_verifiable_first_party_clients = true

  # Guest tokens live for a day or more; they carry no personal data
  token_lifetime_for_anonymous_access_tokens = 86400

  subject_type_authorization {
    user {
      policy = "require_client_grant"
    }
    # UCP guest checkout: a platform's own token (auth0-gemini.tf). Only clients with a client grant
    client {
      policy = "require_client_grant"
    }
    anonymous_user {
      policy = "require_client_grant"
    }
  }

  # agent_subject_claims is not in the provider yet; scripts/auth0-ea-patch.sh sets it
}

resource "auth0_resource_server_scopes" "store" {
  resource_server_identifier = auth0_resource_server.store.identifier

  scopes {
    name        = "cart:write"
    description = "Add and remove trees in the cart"
  }
  scopes {
    name        = "orders:read"
    description = "See your past purchases"
  }
  scopes {
    name        = "orders:write"
    description = "Place orders and pay for them"
  }
  scopes {
    name        = "history:read"
    description = "See the history of your activity, including what agents did for you"
  }
  scopes {
    name        = "poppy:browser-sign-in"
    description = "Let an agent join this browser session"
  }

  scopes {
    name        = "dev.ucp.shopping.checkout:manage"
    description = "Manage Checkout"
  }
  scopes {
    name        = "dev.ucp.shopping.order:read"
    description = "Read Orders"
  }
}

# --- MCP API: MCP tokens must have `resource` equal to the server URL ----------------------

resource "auth0_resource_server" "mcp" {
  name       = "plantmeatree MCP"
  identifier = local.mcp_audience

  signing_alg                                     = "RS256"
  token_lifetime                                  = 3600
  allow_offline_access                            = true
  skip_consent_for_verifiable_first_party_clients = true
  token_lifetime_for_anonymous_access_tokens      = 86400

  subject_type_authorization {
    user {
      policy = "require_client_grant"
    }
    client {
      policy = "deny_all"
    }
    anonymous_user {
      policy = "require_client_grant"
    }
  }
}

resource "auth0_resource_server_scopes" "mcp" {
  resource_server_identifier = auth0_resource_server.mcp.identifier

  scopes {
    name        = "cart:write"
    description = "Add and remove trees in the cart"
  }
  scopes {
    name        = "orders:read"
    description = "See your past purchases"
  }
  scopes {
    name        = "orders:write"
    description = "Place orders and pay for them"
  }
  scopes {
    name        = "history:read"
    description = "See the history of your activity"
  }
}

# --- Admin API: RBAC, permissions in the token ---------------------------------------------

resource "auth0_resource_server" "admin" {
  name       = "plantmeatree Admin API"
  identifier = local.admin_audience

  signing_alg                                     = "RS256"
  token_lifetime                                  = 3600
  token_dialect                                   = "access_token_authz"
  enforce_policies                                = true
  allow_offline_access                            = false
  skip_consent_for_verifiable_first_party_clients = true
}

resource "auth0_resource_server_scopes" "admin" {
  resource_server_identifier = auth0_resource_server.admin.identifier

  scopes {
    name        = "products:write"
    description = "Create and change trees in the catalogue"
  }
  scopes {
    name        = "orders:manage"
    description = "Move orders through scheduled and planted, and refund them"
  }
}

resource "auth0_role" "store_admin" {
  name        = "store-admin"
  description = "Runs the plantmeatree store"
}

resource "auth0_role_permissions" "store_admin" {
  role_id = auth0_role.store_admin.id

  dynamic "permissions" {
    for_each = ["products:write", "orders:manage"]
    content {
      resource_server_identifier = auth0_resource_server.admin.identifier
      name                       = permissions.value
    }
  }

  depends_on = [auth0_resource_server_scopes.admin]
}
