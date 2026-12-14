# Cloudflare owns the zone's data plane resources. Worker code and Workers custom domains
# (www., auth.) are deployed by wrangler, not here.

data "cloudflare_zone" "this" {
  filter = {
    name = var.root_domain
    account = {
      id = var.cloudflare_account_id
    }
  }
}

resource "cloudflare_d1_database" "db" {
  account_id            = var.cloudflare_account_id
  name                  = "plantmeatree"
  primary_location_hint = "oc"

  read_replication = {
    mode = "disabled"
  }
}

resource "cloudflare_r2_bucket" "images" {
  account_id = var.cloudflare_account_id
  name       = "plantmeatree-images"
  location   = "oc"
}

# Photos are served straight from R2 on img., not through the www Worker. Cloudflare creates the DNS record and certificate.
# The bucket's r2.dev address stays off; this host is the only public way in.
resource "cloudflare_r2_custom_domain" "images" {
  account_id  = var.cloudflare_account_id
  bucket_name = cloudflare_r2_bucket.images.name
  domain      = local.images_host
  zone_id     = data.cloudflare_zone.this.zone_id
  enabled     = true
  min_tls     = "1.2"
}

resource "cloudflare_workers_kv_namespace" "cache" {
  account_id = var.cloudflare_account_id
  title      = "plantmeatree-cache"
}

# The apex needs a proxied record for the redirect rule to see the request. 192.0.2.1 is a
# documentation address that is never contacted: Cloudflare answers the redirect at the edge.
resource "cloudflare_dns_record" "apex" {
  zone_id = data.cloudflare_zone.this.zone_id
  name    = var.root_domain
  type    = "A"
  content = "192.0.2.1"
  proxied = true
  ttl     = 1
  comment = "Apex is redirected to www by the apex-to-www ruleset"
}

resource "cloudflare_ruleset" "apex_to_www" {
  zone_id     = data.cloudflare_zone.this.zone_id
  name        = "apex to www"
  description = "Send plantmeatree.net to the canonical www host"
  kind        = "zone"
  phase       = "http_request_dynamic_redirect"

  rules = [{
    ref         = "apex_to_www"
    description = "301 apex to www, keeping path and query"
    expression  = "(http.host eq \"${var.root_domain}\")"
    action      = "redirect"
    action_parameters = {
      from_value = {
        status_code           = 301
        preserve_query_string = true
        target_url = {
          expression = "concat(\"https://${local.www_host}\", http.request.uri.path)"
        }
      }
    }
  }]
}

# Plain http is never served: Cloudflare answers it with a redirect to https (every host in the zone, including
# www., auth. and the apex).
resource "cloudflare_zone_setting" "always_use_https" {
  zone_id    = data.cloudflare_zone.this.zone_id
  setting_id = "always_use_https"
  value      = "on"
}
