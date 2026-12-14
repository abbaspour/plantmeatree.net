# The zone's request log (every request to www., auth. and the apex) goes to New Relic through Logpush.
# Dataset http_requests, one record per request at the edge. Bot Management fields (bot score, JA3, JA4) are Enterprise only
# and are not in this plan's field list. See ../PLAN.md, Phase 7.5.

locals {
  # Request headers to log, as lower-case names. Cloudflare has no wildcard: every header is named (limit 100).
  logpush_request_headers = concat(
    [
      "user-agent",
      "accept",
      "accept-language",
      "origin",
      "referer",
      "x-forwarded-for",
      # Poppy, Web Bot Auth (RFC 9421 signatures), UCP, MCP and DPoP
      "poppy-version",
      "poppy-extensions",
      "ucp-agent",
      "signature",
      "signature-input",
      "signature-agent",
      "content-digest",
      "mcp-protocol-version",
      "mcp-session-id",
      "dpop",
      # Worth keeping for a human reading a record: fetch metadata, what the client accepts, a vendor's own label, and the
      # proxy chain.
      "sec-fetch-site",
      "sec-fetch-mode",
      "sec-fetch-dest",
      "sec-fetch-user",
      "accept-encoding",
      "x-agent",
      "from",
      "via",
      "forwarded",
      "priority",
      "upgrade-insecure-requests",
      # User-agent client hints. Chromium sends the first three by itself on every HTTPS request; the rest only after the
      # site asks with an Accept-CH response header.
      "sec-ch-ua",
      "sec-ch-ua-mobile",
      "sec-ch-ua-platform",
      "sec-ch-ua-platform-version",
      "sec-ch-ua-full-version-list",
      "sec-ch-ua-arch",
      "sec-ch-ua-bitness",
      "sec-ch-ua-model",
      "sec-ch-ua-wow64",
      "sec-ch-ua-form-factors",
      "sec-ch-prefers-color-scheme",
      "sec-ch-prefers-reduced-motion",
    ],
    # TESTING ONLY: raw credentials. Switched off in Phase 8 (variable log_credential_headers).
    var.log_credential_headers ? ["authorization", "poppy-session"] : [],
  )

  # Response headers to log. They say why the Store API refused a request without reading the Worker's own log:
  # the RFC 6750 challenge, the request id the Worker logs under, and x-pmt-auth (apps/www/src/diag.ts), a short
  # summary of what the auth and Session checks decided. None of them carries a credential.
  logpush_response_headers = ["www-authenticate", "x-request-id", "x-pmt-auth"]

  # `make logpush-fields` lists everything this zone's plan offers. Left out on purpose: Cookies, the origin timings and
  # cache-reserve detail (noise), mTLS and the AI-security fields (not used here).
  logpush_fields = [
    "EdgeStartTimestamp", "EdgeEndTimestamp", "RayID", "ParentRayID", "ZoneName",
    "ClientRequestHost", "EdgeRequestHost", "ClientRequestMethod", "ClientRequestURI", "ClientRequestPath",
    "ClientRequestProtocol", "ClientRequestScheme", "ClientRequestReferer", "ClientRequestUserAgent",
    "ClientRequestSource", "ClientRequestBytes", "ClientXRequestedWith",
    "ClientIP", "ClientIPClass", "ClientSrcPort", "ClientASN", "ClientCountry", "ClientRegionCode", "ClientCity",
    "ClientLatitude", "ClientLongitude", "ClientDeviceType", "ClientSSLProtocol", "ClientSSLCipher",
    "ClientTLSKeyExchangeGroup", "ClientTCPRTTMs",
    "EdgeColoCode", "EdgeResponseStatus", "EdgeResponseBytes", "EdgeResponseBodyBytes", "EdgeResponseContentType",
    "EdgeTimeToFirstByteMs", "EdgePathingOp", "EdgePathingSrc", "EdgePathingStatus",
    "CacheCacheStatus", "CacheResponseStatus", "OriginResponseStatus", "OriginResponseDurationMs",
    "WorkerScriptName", "WorkerStatus", "WorkerCPUTime", "WorkerWallTimeUs", "WorkerSubrequest", "WorkerSubrequestCount",
    "SecurityAction", "SecurityActions", "SecurityRuleIDs", "SecuritySources", "WAFAttackScore", "WAFFlags",
    "LeakedCredentialCheckResult", "VerifiedBotCategory",
    "RequestHeaders", "ResponseHeaders",
  ]
}

# Which headers the RequestHeaders and ResponseHeaders fields carry. It must exist before the job that asks for them.
# The phase takes a single rule, so both lists are in it.
resource "cloudflare_ruleset" "log_custom_fields" {
  zone_id     = data.cloudflare_zone.this.zone_id
  name        = "log custom fields"
  description = "Request and response headers added to the Logpush http_requests records"
  kind        = "zone"
  phase       = "http_log_custom_fields"

  rules = [{
    ref         = "log_request_headers"
    description = "Log request headers (raw values) and the Store API's diagnostic response headers"
    expression  = "true"
    action      = "log_custom_field"
    action_parameters = {
      request_fields  = [for h in local.logpush_request_headers : { name = h }]
      response_fields = [for h in local.logpush_response_headers : { name = h }]
    }
  }]
}

# An ACCOUNT job, not a zone job: a zone job for http_requests is refused on this Free zone with 403 code 1004 "missing
# zone subscription" (the zone has no core subscription; the account has the Logpush one). The account job offers the same
# fields and honours the zone's custom-fields ruleset above. Its filter keeps it to this zone if the account gains others.
resource "cloudflare_logpush_job" "newrelic_http_requests" {
  account_id = var.cloudflare_account_id
  name       = "plantmeatree-http-requests-newrelic"
  dataset    = "http_requests"
  enabled    = true
  filter     = jsonencode({ where = { and = [{ key = "ZoneName", operator = "eq", value = var.root_domain }] } })

  # The License ingest key travels in the URL, as New Relic's Logpush integration expects.
  destination_conf = "https://${local.newrelic_log_host}/log/v1?Api-Key=${newrelic_api_access_key.logpush.key}&format=cloudflare"

  output_options = {
    field_names      = local.logpush_fields
    output_type      = "ndjson"
    timestamp_format = "unix" # New Relic needs UNIX timestamps
  }

  # New Relic's limits: batches of up to 5 MB, at least 1000 records. Small traffic means batches go out on the interval.
  max_upload_bytes            = 5000000
  max_upload_records          = 1000
  max_upload_interval_seconds = 30

  depends_on = [cloudflare_ruleset.log_custom_fields]
}
