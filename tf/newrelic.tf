# New Relic receives the edge request log (Cloudflare Logpush, see cloudflare-logpush.tf) and holds the dashboard
# (newrelic-dashboard.tf). The User API key in secrets.auto.tfvars.json makes this ingest key, so only one key is handed
# over. The key ends up in the local Terraform state (gitignored) and in the Logpush destination URL.
# See ../PLAN.md, Phase 7.5.

locals {
  # Logpush writes to the log API of the region the account lives in
  newrelic_log_host = var.newrelic_region == "EU" ? "log-api.eu.newrelic.com" : "log-api.newrelic.com"
}

resource "newrelic_api_access_key" "logpush" {
  account_id  = var.newrelic_account_id
  key_type    = "INGEST"
  ingest_type = "LICENSE"
  name        = "plantmeatree Cloudflare Logpush"
  notes       = "Managed by Terraform (tf/newrelic.tf). Used only by the Cloudflare Logpush job for ${var.root_domain}."
}
