# The dashboard for the edge request log. Three pages: an overview, a search over every request, and one request in full.
# The NRQL assumes New Relic keeps Cloudflare's field names (RayID, ClientIP, ...) and flattens RequestHeaders into
# `RequestHeaders.<header>`. `make -C tf logs-check -v` prints the real attribute names of a record if a widget comes up empty.
# See ../PLAN.md, Phase 7.5.

locals {
  # Every Cloudflare request record. (Not every Log row in the account is one.)
  nr_requests = "FROM Log WHERE ZoneName = '${var.root_domain}'"

  # Narrowed by the search variables on the dashboard (% is the wildcard; the default % keeps everything).
  nr_filtered = <<-EOT
    FROM Log WHERE ZoneName = '${var.root_domain}'
      AND RayID LIKE {{ray}} AND ClientIP LIKE {{ip}} AND ClientRequestHost LIKE {{host}}
      AND ClientRequestURI LIKE {{uri}} AND ClientRequestUserAgent LIKE {{ua}}
  EOT
}

resource "newrelic_one_dashboard" "requests" {
  name        = "plantmeatree requests"
  account_id  = var.newrelic_account_id
  permissions = "public_read_only"

  variable {
    name                 = "ray"
    title                = "Ray ID (use % as a wildcard)"
    type                 = "string"
    replacement_strategy = "string"
    default_values       = ["%"]
  }
  variable {
    name                 = "ip"
    title                = "Client IP"
    type                 = "string"
    replacement_strategy = "string"
    default_values       = ["%"]
  }
  variable {
    name                 = "host"
    title                = "Host"
    type                 = "string"
    replacement_strategy = "string"
    default_values       = ["%"]
  }
  variable {
    name                 = "uri"
    title                = "Path and query"
    type                 = "string"
    replacement_strategy = "string"
    default_values       = ["%"]
  }
  variable {
    name                 = "ua"
    title                = "User agent"
    type                 = "string"
    replacement_strategy = "string"
    default_values       = ["%"]
  }

  # ---------------------------------------------------------------- overview
  page {
    name        = "Overview"
    description = "Who is calling the site"

    widget_billboard {
      title  = "Requests"
      row    = 1
      column = 1
      width  = 3
      height = 3
      nrql_query {
        query = "SELECT count(*) AS 'requests' ${local.nr_requests}"
      }
    }

    widget_billboard {
      title  = "Agent signals (requests carrying)"
      row    = 1
      column = 4
      width  = 5
      height = 3
      nrql_query {
        query = <<-EOT
          SELECT filter(count(*), WHERE `RequestHeaders.poppy-session` IS NOT NULL) AS 'Poppy-Session',
                 filter(count(*), WHERE `RequestHeaders.signature` IS NOT NULL) AS 'Signature (WBA, UCP)',
                 filter(count(*), WHERE `RequestHeaders.ucp-agent` IS NOT NULL) AS 'UCP-Agent',
                 filter(count(*), WHERE `RequestHeaders.mcp-session-id` IS NOT NULL OR `RequestHeaders.mcp-protocol-version` IS NOT NULL) AS 'MCP',
                 filter(count(*), WHERE `RequestHeaders.sec-ch-ua` IS NOT NULL) AS 'Sec-CH-UA'
          ${local.nr_requests}
        EOT
      }
    }

    widget_pie {
      title  = "Status"
      row    = 1
      column = 9
      width  = 4
      height = 3
      nrql_query {
        query = "SELECT count(*) ${local.nr_requests} FACET EdgeResponseStatus"
      }
    }

    widget_line {
      title  = "Requests by host"
      row    = 4
      column = 1
      width  = 12
      height = 3
      nrql_query {
        query = "SELECT count(*) ${local.nr_requests} FACET ClientRequestHost TIMESERIES"
      }
    }

    widget_bar {
      title  = "Top paths"
      row    = 7
      column = 1
      width  = 12
      height = 3
      nrql_query {
        query = "SELECT count(*) ${local.nr_requests} FACET ClientRequestPath LIMIT 15"
      }
    }

    widget_table {
      title  = "Top networks (ASN) and countries"
      row    = 10
      column = 1
      width  = 6
      height = 4
      nrql_query {
        query = "SELECT count(*) AS 'requests', uniqueCount(ClientIP) AS 'IPs' ${local.nr_requests} FACET ClientASN, ClientCountry LIMIT 25"
      }
    }

    widget_table {
      title  = "Top user agents"
      row    = 10
      column = 7
      width  = 6
      height = 4
      nrql_query {
        query = "SELECT count(*) AS 'requests', latest(`RequestHeaders.sec-ch-ua-platform`) AS 'platform' ${local.nr_requests} FACET ClientRequestUserAgent LIMIT 25"
      }
    }
  }

  # ------------------------------------------------------------------ search
  page {
    name        = "Find a request"
    description = "Narrow by the variables above, then open a Ray ID on the next page"

    widget_markdown {
      title  = "How to use"
      row    = 1
      column = 1
      width  = 12
      height = 2
      text   = "Type into the variables at the top (**%** is a wildcard, so `%muse%` finds a user agent containing muse). Copy a **RayID** from the table and paste it into the *Ray ID* variable on the **One request** page."
    }

    widget_table {
      title  = "Matching requests"
      row    = 3
      column = 1
      width  = 12
      height = 7
      nrql_query {
        query = <<-EOT
          SELECT timestamp, RayID, ClientRequestHost AS host, ClientRequestMethod AS method, ClientRequestURI AS uri,
                 EdgeResponseStatus AS status, ClientIP, ClientASN, ClientCountry, ClientRequestUserAgent AS userAgent
          ${local.nr_filtered} LIMIT 200
        EOT
      }
    }
  }

  # ------------------------------------------------------------- one request
  page {
    name        = "One request"
    description = "Every field of one request (set the Ray ID variable)"

    widget_json {
      title  = "The record"
      row    = 1
      column = 1
      width  = 12
      height = 8
      nrql_query {
        query = "SELECT * ${local.nr_filtered} LIMIT 1"
      }
    }

    widget_table {
      title  = "All matching records, every field"
      row    = 9
      column = 1
      width  = 12
      height = 6
      nrql_query {
        query = "SELECT * ${local.nr_filtered} LIMIT 20"
      }
    }
  }
}

output "newrelic_dashboard_url" {
  description = "Open this to see the edge request log"
  value       = newrelic_one_dashboard.requests.permalink
}
