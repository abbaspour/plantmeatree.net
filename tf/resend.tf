# The Resend key we hold can only send, so it cannot create the domain itself. Add plantmeatree.net in
# the Resend dashboard (region: Sydney), then put the records it shows into resend_dns_records
# (terraform.tfvars or resend-records.auto.tfvars.json). They are published here.

resource "cloudflare_dns_record" "resend" {
  for_each = { for r in var.resend_dns_records : "${r.type}-${r.name}" => r }

  zone_id  = data.cloudflare_zone.this.zone_id
  name     = each.value.name
  type     = each.value.type
  content  = each.value.type == "TXT" ? "\"${trim(each.value.value, "\"")}\"" : each.value.value
  priority = each.value.type == "MX" ? coalesce(each.value.priority, 10) : null
  ttl      = 1
  proxied  = false
  comment  = "Resend (email)"
}
