#!/usr/bin/env bash

set -ueo pipefail

DIR="${BASH_SOURCE[0]%/*}"
[ "$DIR" = "${BASH_SOURCE[0]}" ] && DIR="."
readonly DIR

command -v curl >/dev/null || { echo >&2 "error: curl not found"; exit 3; }
command -v jq >/dev/null   || { echo >&2 "error: jq not found";   exit 3; }

function usage() {
    cat <<END >&2
USAGE: $0 [-f secrets.auto.tfvars.json] [-v|-h]
        -f file        # credentials JSON (default tf/secrets.auto.tfvars.json)
        -h|?           # usage
        -v             # verbose

Makes one read-only call to Auth0, Cloudflare, Stripe, Resend and New Relic and says whether each credential
works. Exit 0 only if all do. Credentials are never printed.

eg,
     $0
END
    exit "$1"
}

declare file="${DIR}/../tf/secrets.auto.tfvars.json"
declare opt_verbose=0

while getopts ":f:hv?" opt; do
    case ${opt} in
    f) file=${OPTARG} ;;
    v) opt_verbose=1 ;;
    h) usage 0 ;;
    \?) [[ "${OPTARG}" == "?" ]] && usage 0
        echo >&2 "ERROR: illegal option -- ${OPTARG}"
        usage 1 ;;
    :) echo >&2 "ERROR: option requires an argument -- ${OPTARG}"; usage 1 ;;
    esac
done

[[ -f "${file}" ]] || { echo >&2 "ERROR: ${file} missing; create it from tf/secrets.auto.tfvars.json.example (see README.md)"; usage 1; }

function v() { jq -r --arg k "$1" '.[$k] // empty' "${file}"; }

declare -i failures=0
function report() { # name ok detail
    if [[ "$2" == "true" ]]; then echo "ok    $1"; else echo "FAIL  $1: $3"; failures=$((failures + 1)); fi
}

declare domain client_id client_secret
domain=$(v auth0_domain); client_id=$(v auth0_client_id); client_secret=$(v auth0_client_secret)

# Auth0: client credentials for the Management API, then list the granted scopes
declare auth0_body
auth0_body=$(jq -n --arg c "${client_id}" --arg s "${client_secret}" --arg a "https://${domain}/api/v2/" \
    '{grant_type:"client_credentials",client_id:$c,client_secret:$s,audience:$a}')
declare auth0_resp
auth0_resp=$(curl -s -X POST "https://${domain}/oauth/token" -H 'content-type: application/json' -d "${auth0_body}" || true)
if [[ $(jq -r '.access_token // empty' <<<"${auth0_resp}") != "" ]]; then
    report "auth0 management token (${domain})" true ""
    declare scope
    scope=$(jq -r '.scope' <<<"${auth0_resp}")
    for need in create:actions create:clients create:resource_servers create:custom_domains create:connections update:tenant_settings create:email_provider create:client_grants; do
        [[ " ${scope} " == *" ${need} "* ]] || report "auth0 scope ${need}" false "missing from the management client's grant"
    done
else
    report "auth0 management token (${domain})" false "$(jq -r '[.error, .error_description] | map(select(.)) | join(": ")' <<<"${auth0_resp}" 2>/dev/null)"
fi

# Cloudflare: global API key + email can see the zone, and it is in the account we were given
declare cf_resp
cf_resp=$(curl -s "https://api.cloudflare.com/client/v4/zones?name=plantmeatree.net" \
    -H "X-Auth-Email: $(v cloudflare_email)" -H "X-Auth-Key: $(v cloudflare_api_key)" || true)
declare zone_ok
zone_ok=$(jq -r --arg a "$(v cloudflare_account_id)" '(.success == true) and ((.result | length) == 1) and (.result[0].account.id == $a)' <<<"${cf_resp}" 2>/dev/null || echo false)
report "cloudflare zone plantmeatree.net in the given account" "${zone_ok}" \
    "$(jq -r '(.errors // []) | map(.message) | join("; ")' <<<"${cf_resp}" 2>/dev/null) (zones found: $(jq -r '.result | length' <<<"${cf_resp}" 2>/dev/null))"
[[ ${opt_verbose} -eq 1 ]] && jq -r '.result[0] | "        zone status: \(.status)  nameservers: \(.name_servers | join(","))"' <<<"${cf_resp}" 2>/dev/null

# Stripe: a test-mode key
declare stripe_resp
stripe_resp=$(curl -s https://api.stripe.com/v1/balance -u "$(v stripe_secret_key):" || true)
declare stripe_ok
stripe_ok=$(jq -r '(.livemode == false)' <<<"${stripe_resp}" 2>/dev/null || echo false)
report "stripe test-mode key" "${stripe_ok}" "$(jq -r '.error.message // "not a test-mode key"' <<<"${stripe_resp}" 2>/dev/null | sed -E 's/(sk|rk)_(test|live)_[A-Za-z0-9*]+/<key>/g')"

# Resend: a full-access key can list domains. A "sending access" key can't, and that is all this project needs
# (the Worker and Auth0's SMTP only send), so a refusal that says so counts as a working key.
declare resend_resp
resend_resp=$(curl -s https://api.resend.com/domains -H "Authorization: Bearer $(v resend_api_key)" || true)
declare resend_ok resend_msg
resend_msg=$(jq -r '.message // empty' <<<"${resend_resp}" 2>/dev/null || true)
resend_ok=$(jq -r '(.data | type) == "array"' <<<"${resend_resp}" 2>/dev/null || echo false)
[[ "${resend_msg}" == *"restricted to only send emails"* ]] && resend_ok=true
report "resend api key" "${resend_ok}" "${resend_msg:-unexpected response}"
[[ ${opt_verbose} -eq 1 ]] && jq -r '.data[]? | "        resend domain: \(.name) \(.status)"' <<<"${resend_resp}" 2>/dev/null

# New Relic: a USER key (NRAK-...) that can see the account. Only whether it works is reported, never the user or the key.
declare nr_host="api.newrelic.com"
[[ "$(v newrelic_region)" == "EU" ]] && nr_host="api.eu.newrelic.com"
declare nr_body nr_resp nr_ok
nr_body=$(jq -n --arg id "$(v newrelic_account_id)" '{query: "{ actor { account(id: \($id)) { id } } }"}')
nr_resp=$(curl -s "https://${nr_host}/graphql" -H "API-Key: $(v newrelic_api_key)" -H 'content-type: application/json' -d "${nr_body}" || true)
nr_ok=$(jq -r '((.errors // []) | length == 0) and (.data.actor.account.id != null)' <<<"${nr_resp}" 2>/dev/null || echo false)
report "new relic user key and account (${nr_host})" "${nr_ok}" "$(jq -r '(.errors // []) | map(.message) | join("; ")' <<<"${nr_resp}" 2>/dev/null | cut -c1-150)"

[[ ${failures} -eq 0 ]] || exit 1
