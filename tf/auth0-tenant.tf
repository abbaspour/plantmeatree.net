resource "auth0_tenant" "this" {
  friendly_name    = "Plant Me a Tree"
  support_email    = "hello@${var.root_domain}"
  default_audience = local.store_audience

  # Agents (ChatGPT, Claude, Gemini, Muse) identify the API with the RFC 8707 `resource` parameter
  resource_parameter_profile = "compatibility"

  # Third-party agents register with a client_id URL (CIMD) or with DCR (ChatGPT)
  client_id_metadata_document_supported                      = true
  client_id_metadata_document_dynamic_registration_supported = true

  flags {
    enable_dynamic_client_registration = true
    enable_apis_section                = true
    enable_client_connections          = false
    use_scope_descriptions_for_consent = true
  }

  sessions {
    oidc_logout_prompt_enabled = false

    # Guests get an anonymous Auth0 session so their cart and history can follow them into an account
    anonymous {
      activate_cookie     = true
      lifetime_in_minutes = 43200 # 30 days
    }
  }

  # The default audience must exist before the tenant points at it
  depends_on = [auth0_resource_server.store]
}

# New Universal Login with Identifier First: required for database-connection email OTP
resource "auth0_prompt" "this" {
  universal_login_experience = "new"
  identifier_first           = true
}
