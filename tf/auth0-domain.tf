# auth.plantmeatree.net is an Auth0 self-managed custom domain. Auth0 does not terminate TLS for it:
# the auth-proxy Worker (apps/auth-proxy) does, and forwards to Auth0's origin with the cname-api-key.
# The proxy sets true-client-ip from Cloudflare's cf-connecting-ip (and drops any client-supplied copy), which is
# the header Auth0 reads for the end user's IP.

resource "auth0_custom_domain" "auth" {
  domain                  = local.auth_host
  type                    = "self_managed_certs"
  custom_client_ip_header = "true-client-ip"
}

locals {
  # Auth0 returns the verification record(s) once the domain exists
  auth_domain_txt = one([
    for m in auth0_custom_domain.auth.verification[0].methods : m if upper(m.name) == "TXT"
  ])
}

resource "cloudflare_dns_record" "auth_domain_verification" {
  zone_id = data.cloudflare_zone.this.zone_id
  name    = local.auth_domain_txt.domain
  type    = "TXT"
  content = "\"${local.auth_domain_txt.record}\""
  ttl     = 300
  comment = "Auth0 custom domain ownership"
}

resource "auth0_custom_domain_verification" "auth" {
  custom_domain_id = auth0_custom_domain.auth.id

  timeouts {
    create = "15m"
  }

  depends_on = [cloudflare_dns_record.auth_domain_verification]
}
