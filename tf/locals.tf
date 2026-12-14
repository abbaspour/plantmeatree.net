locals {
  www_host    = "www.${var.root_domain}"
  images_host = "img.${var.root_domain}"
  auth_host   = "auth.${var.root_domain}"
  admin_host  = "admin.${var.root_domain}"

  # OAuth audiences (resource server identifiers)
  store_audience = "https://${local.www_host}"
  mcp_audience   = "https://${local.www_host}/mcp"
  admin_audience = "https://${local.admin_host}/api"
  mgmt_audience  = "https://${var.auth0_domain}/api/v2/"

  # Claim the link-anonymous Action adds so the API can merge a guest's history into the account
  claim_namespace = "https://${var.root_domain}/"

  # nonsensitive: it only says whether a secret was provided, never its value
  google_enabled   = nonsensitive(var.google_client_id != "" && var.google_client_secret != "")
  facebook_enabled = nonsensitive(var.facebook_client_id != "" && var.facebook_client_secret != "")

  email_forwarding_enabled = var.email_forward_to != ""

  # Names matter: the link-by-verified-email Action keys on them (see actions/link-by-verified-email.js)
  customer_connections = concat(
    ["customers"],
    local.google_enabled ? ["google-oauth2"] : [],
    local.facebook_enabled ? ["facebook"] : [],
  )

  web_callbacks = [
    "https://${local.www_host}/",
    "https://${local.www_host}/auth/callback",
    "${var.web_dev_origin}/",
    "${var.web_dev_origin}/auth/callback",
  ]
  web_origins = ["https://${local.www_host}", var.web_dev_origin]
}
