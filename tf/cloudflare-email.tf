# Inbound mail: Cloudflare Email Routing (free) forwards every address @plantmeatree.net to one mailbox. Sending is
# Resend's (resend.tf); its DKIM is resend._domainkey and its SPF lives on the send. subdomain, so the apex MX and SPF
# published here don't clash with it, and DKIM keeps DMARC passing for what Resend sends.
#
# The destination is an account-level address that Cloudflare verifies by email (a click). Terraform doesn't manage
# it: add and verify it once in the dashboard (Email > Email Routing > Destination addresses), then set
# email_forward_to. Skipped while email_forward_to is empty.

# Enabling routing on the zone also publishes its DNS: MX route1/2/3.mx.cloudflare.net and the apex SPF
# (v=spf1 include:_spf.mx.cloudflare.net ~all). Cloudflare owns and locks those records, so they aren't declared here.
# (cloudflare_email_routing_dns is for routing a subdomain; on the apex the API refuses it.)
resource "cloudflare_email_routing_settings" "this" {
  count = local.email_forwarding_enabled ? 1 : 0

  zone_id = data.cloudflare_zone.this.zone_id
}

# One catch-all per zone: hello@ (Auth0's support email), orders@ (replies to order emails) and anything else.
# It always exists, so Terraform can't destroy it (the provider warns); emptying email_forward_to leaves it as it is.
resource "cloudflare_email_routing_catch_all" "this" {
  count = local.email_forwarding_enabled ? 1 : 0

  zone_id = data.cloudflare_zone.this.zone_id
  name    = "everything to the owner"
  enabled = true

  matchers = [{ type = "all" }]
  actions  = [{ type = "forward", value = [var.email_forward_to] }]

  depends_on = [cloudflare_email_routing_settings.this]
}
