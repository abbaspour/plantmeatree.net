output "zone_id" {
  value = data.cloudflare_zone.this.zone_id
}

output "d1_database_id" {
  value = cloudflare_d1_database.db.id
}

output "d1_database_name" {
  value = cloudflare_d1_database.db.name
}

output "r2_bucket_name" {
  value = cloudflare_r2_bucket.images.name
}

output "images_origin" {
  description = "Public origin of the R2 photo bucket (custom domain); the www Worker builds image URLs from it"
  value       = "https://${cloudflare_r2_custom_domain.images.domain}"
}

output "kv_namespace_id" {
  value = cloudflare_workers_kv_namespace.cache.id
}

output "auth0_domain" {
  description = "Canonical tenant domain (the Action and the Management API use this)"
  value       = var.auth0_domain
}

output "auth_host" {
  value = local.auth_host
}

output "web_client_id" {
  value = auth0_client.web.client_id
}

output "admin_client_id" {
  value = auth0_client.admin.client_id
}

output "mcp_obo_client_id" {
  description = "The MCP server's Custom API client: On-Behalf-Of token exchange for the Store API"
  value       = auth0_client.mcp_obo.client_id
}

output "mcp_obo_client_secret" {
  value     = auth0_client_credentials.mcp_obo.client_secret
  sensitive = true
}

output "mcp_guest_client_id" {
  description = "Starts Auth0 anonymous sessions for MCP guests"
  value       = auth0_client.mcp_guest.client_id
}

output "mcp_guest_client_secret" {
  value     = auth0_client_credentials.mcp_guest.client_secret
  sensitive = true
}

output "store_audience" {
  value = local.store_audience
}

output "mcp_audience" {
  value = local.mcp_audience
}

output "admin_audience" {
  value = local.admin_audience
}

output "custom_domain_origin" {
  description = "Auth0 origin the auth-proxy Worker forwards to"
  value       = auth0_custom_domain_verification.auth.origin_domain_name
}

output "custom_domain_cname_api_key" {
  description = "Sent by auth-proxy as the cname-api-key header"
  value       = auth0_custom_domain_verification.auth.cname_api_key
  sensitive   = true
}

output "stripe_webhook_secret" {
  value     = stripe_webhook_endpoint.orders.secret
  sensitive = true
}

output "log_poppy_requests" {
  description = "TESTING ONLY: whether auth-proxy logs /poppy/* requests and responses in full (variable log_poppy_requests)"
  value       = var.log_poppy_requests == null ? var.log_credential_headers : var.log_poppy_requests
}
