# A Logpush Transformer (SQL run on each batch before delivery) that labels every request with the personal agent it looks like:
# AgentName, AgentConfidence and AgentEvidence are added to the record New Relic receives. Experimental: a label means "these
# signals point at X", not "verified as X" (nothing here checks a signature).
# The rules are data: agents/agents.json (by hand) and agents/ip-ranges.json (`make -C tf agent-ips`). See ../docs/agent-detection.md
# and ../PLAN.md, Phase 7.6.
#
# The Cloudflare provider has no resource for transformers, so scripts/logpush-transformer.sh creates the transformer and attaches
# it to the job through the API. It runs the fixtures in agents/fixtures.json against Cloudflare's preview endpoint first, and a
# failing fixture fails the apply, with the previously attached transformer left in place.

locals {
  agents_cfg = jsondecode(file("${path.module}/agents/agents.json"))
  agent_ips  = jsondecode(file("${path.module}/agents/ip-ranges.json"))
  agents     = local.agents_cfg.agents

  # One vendor IP list as a SQL condition on the helper columns _ip4 (the address as an integer) and _ip6 (the text form).
  agent_ip_pred = {
    for name, l in local.agent_ips.lists : name => length(l.ipv4) + length(l.ipv6) == 0 ? "false" : "(${join(" OR ", concat(
      [for r in l.ipv4 : r[0] == r[1] ? format("_ip4 = %d", r[0]) : format("_ip4 BETWEEN %d AND %d", r[0], r[1])],
      length(l.ipv6) == 0 ? [] : [format("_ip6 IN (%s)", join(", ", [for a in l.ipv6 : "'${a}'"]))],
    ))})"
  }

  # The Signature-Agent header names the signer's host, in one of three shapes: "https://host", https://host or g="https://host".
  agent_sig_pred = {
    for a in local.agents : a.id => length(a.signature_agents) == 0 ? "false" : join(" OR ",
    [for h in a.signature_agents : "regexp_like(_sa, '//${replace(h, ".", "\\.")}($|[/\":;, ])')"])
  }

  agent_ua_pred = {
    for a in local.agents : a.id => (a.ua_regex == null && length(a.headers) == 0) ? "false" : join(" OR ", concat(
      a.ua_regex == null ? [] : ["regexp_like(_ua, '${a.ua_regex}')"],
      [for k, v in a.headers : "strpos(lower(coalesce(RequestHeaders ->> '${k}', '')), '${v}') > 0"],
    ))
  }

  # Per agent: _<id>_sig (signature host), _<id>_ua (UA token or vendor header), _<id>_ip (vendor IP list), _<id>_fp (raw SQL)
  agent_columns = join(",\n", flatten([
    for a in local.agents : [
      "    ${local.agent_sig_pred[a.id]} AS _${a.id}_sig",
      "    ${local.agent_ua_pred[a.id]} AS _${a.id}_ua",
      "    ${a.ip_list == null ? "false" : local.agent_ip_pred[a.ip_list]} AS _${a.id}_ip",
      "    ${a.sql == null ? "false" : a.sql} AS _${a.id}_fp",
    ]
  ]))

  other_ai_ua = "regexp_like(_ua, '${local.agents_cfg.other_ai_ua_regex}')"
  other_ai_ip = length(local.agents_cfg.other_ai_ip_lists) == 0 ? "false" : join(" OR ", [for k in local.agents_cfg.other_ai_ip_lists : local.agent_ip_pred[k]])

  # First hit wins: every agent's signature, then every agent's UA, then fingerprints, then the generic buckets.
  agent_rules = concat(
    [for a in local.agents : {
      cond = "_${a.id}_sig", name = a.name
      conf = "CASE WHEN _vb <> '' THEN 'cf-verified' WHEN _${a.id}_ip THEN 'ip-verified' ELSE 'signed-claim' END"
    } if length(a.signature_agents) > 0],
    [for a in local.agents : {
      cond = "_${a.id}_ua", name = a.name
      conf = "CASE WHEN _vb <> '' THEN 'cf-verified' WHEN _${a.id}_ip THEN 'ip-verified' ELSE 'ua-claim' END"
    } if a.ua_regex != null || length(a.headers) > 0],
    [for a in local.agents : { cond = "_${a.id}_fp", name = a.name, conf = "'fingerprint'" } if a.sql != null],
    [
      { cond = "_sa <> ''", name = "Other signed agent", conf = "'signed-claim'" },
      { cond = "(_other_ai_ua OR _other_ai_ip)", name = "Other AI agent", conf = "CASE WHEN _other_ai_ip THEN 'ip-verified' ELSE 'ua-claim' END" },
      { cond = "_poppy", name = "Poppy agent (unattributed)", conf = "'fingerprint'" },
      { cond = "_auto", name = "Unattributed automation", conf = "'fingerprint'" },
    ],
  )

  agent_sql = templatefile("${path.module}/logpush-agents.sql.tftpl", {
    zone          = var.root_domain
    agent_columns = local.agent_columns
    other_ai_ua   = local.other_ai_ua
    other_ai_ip   = local.other_ai_ip
    poppy_paths   = join(" OR ", [for p in local.agents_cfg.poppy_paths : "starts_with(_path, '${p}')"])
    hosting_asns  = join(", ", local.agents_cfg.hosting_asns)
    any_ua        = join(" OR ", concat([for a in local.agents : "_${a.id}_ua"], ["_other_ai_ua"]))
    any_ip        = join(" OR ", concat([for a in local.agents : "_${a.id}_ip" if a.ip_list != null], ["_other_ai_ip"]))
    rule_names    = join("\n", [for r in local.agent_rules : "      WHEN ${r.cond} THEN '${r.name}'"])
    rule_confs    = join("\n", [for r in local.agent_rules : "      WHEN ${r.cond} THEN ${r.conf}"])
    fields        = join(",\n  ", local.logpush_fields)
  })
}

# `make -C tf transformer-sql` prints it; `make -C tf transformer-test` runs the fixtures against it without changing anything.
resource "terraform_data" "logpush_transformer" {
  # Re-attach whenever the SQL, the fixtures or the job change: a provider update of the job may not carry transformer_id.
  triggers_replace = [
    sha256(local.agent_sql),
    filesha256("${path.module}/agents/fixtures.json"),
    cloudflare_logpush_job.newrelic_http_requests.id,
    sha256(jsonencode({
      name           = cloudflare_logpush_job.newrelic_http_requests.name
      enabled        = cloudflare_logpush_job.newrelic_http_requests.enabled
      output_options = cloudflare_logpush_job.newrelic_http_requests.output_options
      max_bytes      = cloudflare_logpush_job.newrelic_http_requests.max_upload_bytes
      max_records    = cloudflare_logpush_job.newrelic_http_requests.max_upload_records
      max_interval   = cloudflare_logpush_job.newrelic_http_requests.max_upload_interval_seconds
    })),
  ]

  lifecycle {
    precondition {
      condition     = length(local.agent_sql) < 32768
      error_message = "The rendered transformer SQL is ${length(local.agent_sql)} bytes; Cloudflare's limit is 32768 (32 KB). Shorten agents/ip-ranges.json."
    }
  }

  provisioner "local-exec" {
    command = "${path.module}/../scripts/logpush-transformer.sh -f ${path.module}/secrets.auto.tfvars.json -T ${path.module}/agents/fixtures.json -A ${cloudflare_logpush_job.newrelic_http_requests.id}"
    environment = {
      TRANSFORMER_SQL = local.agent_sql
    }
  }
}

output "agent_transformer_sql" {
  description = "The rendered transformer SQL (public: it holds only vendor IP ranges and header rules)"
  value       = local.agent_sql
}
