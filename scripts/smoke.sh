#!/usr/bin/env bash

set -ueo pipefail

DIR="${BASH_SOURCE[0]%/*}"
[ "$DIR" = "${BASH_SOURCE[0]}" ] && DIR="."
readonly DIR

command -v curl >/dev/null || { echo >&2 "error: curl not found"; exit 3; }
command -v jq >/dev/null   || { echo >&2 "error: jq not found";   exit 3; }

function usage() {
    cat <<END >&2
USAGE: $0 [-d domain] [-v|-h]
        -d domain      # root domain (default plantmeatree.net)
        -h|?           # usage
        -v             # verbose: show what each check saw

Checks a deployed plantmeatree: apex redirect, catalogue API, images, the auth proxy and its discovery
documents. Exit 0 only if every check passes.

eg,
     $0 -d plantmeatree.net
END
    exit "$1"
}

declare domain='plantmeatree.net'
declare opt_verbose=0

while getopts ":d:hv?" opt; do
    case ${opt} in
    d) domain=${OPTARG} ;;
    v) opt_verbose=1 ;;
    h) usage 0 ;;
    \?) [[ "${OPTARG}" == "?" ]] && usage 0
        echo >&2 "ERROR: illegal option -- ${OPTARG}"
        usage 1 ;;
    :) echo >&2 "ERROR: option requires an argument -- ${OPTARG}"; usage 1 ;;
    esac
done

declare -i failures=0

# check <name> <expected> <actual>
function check() {
    if [[ "$2" == "$3" ]]; then
        echo "ok    $1"
    else
        echo "FAIL  $1: expected '$2', got '$3'"
        failures=$((failures + 1))
    fi
}

function status() { curl -s -o /dev/null -w '%{http_code}' "$@" || true; }

check "apex redirects to www" "301 https://www.${domain}/trees" \
    "$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "https://${domain}/trees" || true)"

declare products
products=$(curl -s "https://www.${domain}/api/products" || true)
check "catalogue lists six trees" "6" "$(jq -r '.products | length' <<<"${products}" 2>/dev/null || echo none)"
[[ ${opt_verbose} -eq 1 ]] && jq -r '.products[].slug' <<<"${products}" 2>/dev/null | sed 's/^/        /'

check "tree photo is served" "200 image/jpeg" \
    "$(curl -s -o /dev/null -w '%{http_code} %{content_type}' "https://img.${domain}/trees/waratah.jpg" || true)"
check "cart asks for a token" "401" "$(status "https://www.${domain}/api/cart")"

declare ucp
ucp=$(curl -s "https://www.${domain}/.well-known/ucp" || true)
check "UCP profile: version and signing key" "2026-08-25 1" "$(jq -r '"\(.ucp.version) \(.keys | length)"' <<<"${ucp}" 2>/dev/null || echo none)"
check "UCP: checkout needs a platform" "400" "$(curl -s -o /dev/null -w '%{http_code}' -X POST "https://www.${domain}/ucp/checkout-sessions" || true)"

declare poppy
poppy=$(curl -s "https://www.${domain}/.well-known/poppy.json" || true)
check "Poppy: the host that serves poppy.json" "www.${domain}" "$(jq -r '.organization.domain' <<<"${poppy}" 2>/dev/null || echo none)"
check "Poppy: openapi, mcp and the browser join are listed" "openapi mcp true" \
    "$(jq -r '"\(.apis[0].type) \(.apis[1].type) \(.web.browser_session_endpoint != null)"' <<<"${poppy}" 2>/dev/null || echo none)"
check "Poppy: protected resource names the issuer" "https://auth.${domain}/" \
    "$(curl -s "https://www.${domain}/.well-known/oauth-protected-resource" | jq -r '.authorization_servers[0]' 2>/dev/null || echo none)"
check "Poppy: the issuer lists this site in protected_resources" "true" \
    "$(curl -s "https://auth.${domain}/.well-known/oauth-authorization-server" | jq -r --arg r "https://www.${domain}" '(.protected_resources // []) | index($r) != null' 2>/dev/null || echo none)"
check "Poppy: OpenAPI description loads" "true" "$(curl -s "https://www.${domain}/openapi.json" | jq -r '.openapi | startswith("3.")' 2>/dev/null || echo none)"
check "Poppy: a bad Session header is invalid_session (400)" "400 invalid_session" \
    "$(curl -s -w ' %{http_code}' -H 'Poppy-Version: 1.0' -H 'Poppy-Session: nonsense' "https://www.${domain}/api/cart" | jq -rR 'capture("(?<c>[0-9]+)$").c + " " + (sub(" [0-9]+$"; "") | fromjson.error)' 2>/dev/null || echo none)"
check "Poppy: tasks answer without a Session" "200" "$(status "https://www.${domain}/poppy/tasks")"

declare oidc
oidc=$(curl -s "https://auth.${domain}/.well-known/openid-configuration" || true)
check "auth proxy: issuer is the custom domain" "https://auth.${domain}/" "$(jq -r '.issuer' <<<"${oidc}" 2>/dev/null || echo none)"
check "auth proxy: JWKS has keys" "true" "$(curl -s "https://auth.${domain}/.well-known/jwks.json" | jq -r '(.keys | length) > 0' 2>/dev/null || echo none)"
check "auth proxy: CIMD advertised" "true" "$(jq -r '.client_id_metadata_document_supported' <<<"${oidc}" 2>/dev/null || echo none)"

[[ ${failures} -eq 0 ]] || { echo "${failures} check(s) failed"; exit 1; }
echo "all checks passed"
