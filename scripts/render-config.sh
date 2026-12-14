#!/usr/bin/env bash

set -ueo pipefail

DIR="${BASH_SOURCE[0]%/*}"
[ "$DIR" = "${BASH_SOURCE[0]}" ] && DIR="."
readonly DIR

command -v jq >/dev/null        || { echo >&2 "error: jq not found";        exit 3; }
command -v terraform >/dev/null || { echo >&2 "error: terraform not found"; exit 3; }

function usage() {
    cat <<END >&2
USAGE: $0 [-t terraform_dir] [-v|-h]
        -t dir         # Terraform directory to read outputs from (default tf)
        -h|?           # usage
        -v             # verbose

Writes apps/www/wrangler.jsonc and apps/auth-proxy/wrangler.jsonc from the Terraform outputs. Both are
gitignored: they hold this account's resource ids. Run after every terraform apply.

eg,
     $0
END
    exit "$1"
}

declare tf_dir="${DIR}/../tf"
declare opt_verbose=0

while getopts ":t:hv?" opt; do
    case ${opt} in
    t) tf_dir=${OPTARG} ;;
    v) opt_verbose=1 ;;
    h) usage 0 ;;
    \?) [[ "${OPTARG}" == "?" ]] && usage 0
        echo >&2 "ERROR: illegal option -- ${OPTARG}"
        usage 1 ;;
    :) echo >&2 "ERROR: option requires an argument -- ${OPTARG}"; usage 1 ;;
    esac
done

declare out
out=$(terraform -chdir="${tf_dir}" output -json)
readonly out
[[ "$(jq -r '.d1_database_id.value // empty' <<<"${out}")" != "" ]] \
    || { echo >&2 "ERROR: no Terraform outputs yet; run: make -C tf apply"; exit 1; }

declare www_host root_domain
www_host="www.$(jq -r '.auth_host.value | sub("^auth\\."; "")' <<<"${out}")"
root_domain=${www_host#www.}
readonly www_host root_domain

# ECHO_ENABLED turns on echo (/api/echo, the MCP echo tool, /ucp/echo; apps/www/src/echo.ts), for troubleshooting clients. TESTING ONLY: Phase 8 sets it "false".
# The website (apps/web, built into dist) is served by the same Worker. The directory must exist at deploy time,
# so `make -C apps deploy` builds it first. API and discovery paths run the Worker before the assets.
declare -r assets='{"directory":"../web/dist","binding":"ASSETS","not_found_handling":"single-page-application","run_worker_first":["/api/*","/mcp","/mcp/*","/ucp/*","/.well-known/*","/poppy/*","/skills/*","/openapi.json"]}'

jq -n --argjson out "${out}" --arg www "${www_host}" --arg root "${root_domain}" --argjson assets "${assets}" '
{
  name: "plantmeatree-www",
  main: "src/index.ts",
  compatibility_date: "2026-11-01",
  compatibility_flags: ["nodejs_compat"],
  observability: { enabled: true },
  routes: [{ pattern: $www, custom_domain: true }],
  triggers: { crons: ["*/5 * * * *"] },
  d1_databases: [{
    binding: "DB",
    database_name: $out.d1_database_name.value,
    database_id: $out.d1_database_id.value,
    migrations_dir: "../../db/migrations"
  }],
  r2_buckets: [{ binding: "IMAGES", bucket_name: $out.r2_bucket_name.value }],
  kv_namespaces: [{ binding: "CACHE", id: $out.kv_namespace_id.value }],
  vars: {
    ORIGIN: ("https://" + $www),
    IMAGES_ORIGIN: $out.images_origin.value,
    AUTH_ISSUER: ("https://" + $out.auth_host.value + "/"),
    API_AUDIENCE: $out.store_audience.value,
    MCP_AUDIENCE: $out.mcp_audience.value,
    WEB_CLIENT_ID: $out.web_client_id.value,
    MCP_OBO_CLIENT_ID: $out.mcp_obo_client_id.value,
    MCP_GUEST_CLIENT_ID: $out.mcp_guest_client_id.value,
    EMAIL_FROM: ("plantmeatree <orders@" + $root + ">"),
    BUSINESS_NAME: "plantmeatree",
    BUSINESS_ABN: "00 000 000 000",
    ECHO_ENABLED: "true"
  }
} + (if $assets == null then {} else { assets: $assets } end)' >"${DIR}/../apps/www/wrangler.jsonc"

# LOG_POPPY_REQUESTS (auth-proxy) logs /poppy/* requests and responses in full. TESTING ONLY: Terraform log_poppy_requests.
jq -n --argjson out "${out}" '
{
  name: "plantmeatree-auth-proxy",
  main: "src/index.ts",
  compatibility_date: "2026-11-01",
  observability: { enabled: true },
  routes: [{ pattern: $out.auth_host.value, custom_domain: true }],
  vars: {
    AUTH0_ORIGIN: $out.custom_domain_origin.value,
    LOG_POPPY_REQUESTS: (($out.log_poppy_requests.value // false) | tostring)
  }
}' >"${DIR}/../apps/auth-proxy/wrangler.jsonc"

# The website reads these at build time. They are not secret: they end up in the page's JavaScript anyway.
jq -r '"VITE_AUTH0_DOMAIN=\(.auth_host.value)\nVITE_AUTH0_CLIENT_ID=\(.web_client_id.value)\nVITE_API_AUDIENCE=\(.store_audience.value)"' \
    <<<"${out}" >"${DIR}/../apps/web/.env.local"

echo "wrote apps/www/wrangler.jsonc, apps/auth-proxy/wrangler.jsonc and apps/web/.env.local"
[[ ${opt_verbose} -eq 1 ]] && jq . "${DIR}/../apps/www/wrangler.jsonc" >&2
exit 0
