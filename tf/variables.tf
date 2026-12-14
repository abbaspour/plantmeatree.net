# Every value without a default comes from secrets.auto.tfvars.json (gitignored; see ../README.md and
# secrets.auto.tfvars.json.example).

variable "root_domain" {
  type        = string
  description = "The registered domain. It must already be a zone in the Cloudflare account."
  default     = "plantmeatree.net"
}

# --- Auth0 (a Management API client with full grants; Terraform provider + scripts) ---

variable "auth0_domain" {
  type        = string
  description = "Canonical Auth0 tenant domain, eg plantmeatree.au.auth0.com. Not the custom domain."
}

variable "auth0_client_id" {
  type = string
}

variable "auth0_client_secret" {
  type      = string
  sensitive = true
}

# --- Cloudflare (global API key + account email) ---

variable "cloudflare_email" {
  type = string
}

variable "cloudflare_account_id" {
  type = string
}

variable "cloudflare_api_key" {
  type      = string
  sensitive = true
}

# --- Stripe (TEST mode only) ---

variable "stripe_secret_key" {
  type      = string
  sensitive = true

  validation {
    condition     = can(regex("^(sk|rk)_test_", var.stripe_secret_key))
    error_message = "Only Stripe TEST keys (sk_test_ / rk_test_) are accepted. This project never touches live mode."
  }
}

# --- Resend ---

variable "resend_api_key" {
  type        = string
  sensitive   = true
  description = "Used as the SMTP password for Auth0 emails, and by the Worker for order emails."
}

variable "resend_dns_records" {
  type = list(object({
    type     = string
    name     = string
    value    = string
    priority = optional(number)
  }))
  description = "DKIM/SPF/return-path records Resend asks for. Paste them from the Resend dashboard (or scripts/resend-domain.sh)."
  default     = []
}

# --- Social logins. Leave empty until the OAuth apps exist: the connections are skipped. ---

variable "google_client_id" {
  type    = string
  default = ""
}

variable "google_client_secret" {
  type      = string
  default   = ""
  sensitive = true
}

# The OAuth client in the separate GCP project for UCP (ucp-tenant-setup.md, 3b). Google signs Streamlined Linking
# ID tokens with this client ID as their audience, so the Google connection must accept it. Auth0 needs only the ID.
variable "google_ucp_client_id" {
  type        = string
  description = "OAuth client ID of the UCP GCP project (...apps.googleusercontent.com). Empty: no allowed_audiences."
  default     = ""
}

variable "google_ucp_project_id" {
  type        = string
  description = "Project ID (not number) of the UCP GCP project. Google's account-linking callbacks end in /r/<project-id>. Empty: no Google (Gemini) application."
  default     = ""
}

variable "facebook_client_id" {
  type    = string
  default = ""
}

variable "facebook_client_secret" {
  type      = string
  default   = ""
  sensitive = true
}

# --- Inbound mail (cloudflare-email.tf) ---

variable "email_forward_to" {
  type        = string
  description = "Mailbox that receives all mail for @<root_domain>. Must already be a verified Email Routing destination address on the Cloudflare account. Empty: no inbound mail."
  default     = ""
}

variable "import_existing_google_connection" {
  type        = string
  description = "Connection id (con_...) of the tenant's pre-existing google-oauth2 connection, if there is one. Auth0 names must be unique, so Terraform adopts it instead of creating a second."
  default     = ""
}

variable "web_dev_origin" {
  type        = string
  description = "Local Vite dev server, allowed as a callback/origin for the SPA."
  default     = "http://localhost:5173"
}

# --- New Relic (edge logs from Cloudflare Logpush; see ../PLAN.md, Phase 7.5) ---

variable "newrelic_account_id" {
  type        = string
  description = "The New Relic account that receives the logs and holds the dashboard."
}

variable "newrelic_api_key" {
  type        = string
  sensitive   = true
  description = "A New Relic USER API key (NRAK-...). Terraform uses it to create the ingest key and the dashboard."

  validation {
    condition     = startswith(var.newrelic_api_key, "NRAK-")
    error_message = "newrelic_api_key must be a User API key (it starts with NRAK-), not a license or ingest key."
  }
}

variable "newrelic_region" {
  type        = string
  description = "US or EU: the data center of the New Relic account."
  default     = "US"

  validation {
    condition     = contains(["US", "EU"], var.newrelic_region)
    error_message = "newrelic_region must be US or EU."
  }
}

variable "log_credential_headers" {
  type        = bool
  description = <<-EOT
    TESTING ONLY. When true, the raw Authorization and Poppy-Session request headers are logged to New Relic, so anyone
    with access to that account can read live access tokens. Phase 8 (hardening) sets this to false. Set it in
    secrets.auto.tfvars.json to change it.
  EOT
  default     = true
}

variable "log_poppy_requests" {
  type        = bool
  description = <<-EOT
    TESTING ONLY. When true, the auth-proxy Worker writes every /poppy/* request (Auth0's browser join) and Auth0's response
    to its log in full: headers, cookies and bodies, so the agent's access token and Poppy-Session JWT, the one-time join
    code and the join cookie are readable in Workers Logs (kept a few days). Unset: follows log_credential_headers.
  EOT
  default     = null
  nullable    = true
}
