#!/usr/bin/env bash

set -ueo pipefail

DIR="${BASH_SOURCE[0]%/*}"
[ "$DIR" = "${BASH_SOURCE[0]}" ] && DIR="."
readonly DIR

command -v curl >/dev/null    || { echo >&2 "error: curl not found";    exit 3; }
command -v jq >/dev/null      || { echo >&2 "error: jq not found";      exit 3; }
command -v openssl >/dev/null || { echo >&2 "error: openssl not found"; exit 3; }

function usage() {
    cat <<END >&2
USAGE: $0 [-f secrets.auto.tfvars.json] [-u base_url] [-w seconds] [-v|-h]
        -f file        # credentials JSON (default tf/secrets.auto.tfvars.json)
        -u base_url    # the site to call (default https://www.plantmeatree.net)
        -w seconds     # how long to wait for the record to reach New Relic (default 240)
        -h|?           # usage
        -v             # verbose: also print the names of all attributes of the record

Sends one request with known test headers, then asks New Relic (NerdGraph, read-only) for that request by its
Ray ID, and checks the record and the custom headers arrived. Logpush delivers about every 30 seconds, and New
Relic needs a little longer to index. Header values are never printed.

eg,
     $0 -w 300
END
    exit "$1"
}

declare file="${DIR}/../tf/secrets.auto.tfvars.json"
declare base_url='https://www.plantmeatree.net'
declare -i wait_seconds=240
declare opt_verbose=0

while getopts ":f:u:w:hv?" opt; do
    case ${opt} in
        f) file=${OPTARG} ;;
    u) base_url=${OPTARG} ;;
    w) wait_seconds=${OPTARG} ;;
    v) opt_verbose=1 ;;
    h) usage 0 ;;
    \?) [[ "${OPTARG}" == "?" ]] && usage 0
        echo >&2 "ERROR: illegal option -- ${OPTARG}"
        usage 1 ;;
    :) echo >&2 "ERROR: option requires an argument -- ${OPTARG}"; usage 1 ;;
    esac
done

[[ -f "${file}" ]] || { echo >&2 "ERROR: ${file} missing"; usage 1; }

function v() { jq -r --arg k "$1" '.[$k] // empty' "${file}"; }

declare nr_host='api.newrelic.com'
[[ "$(v newrelic_region)" == 'EU' ]] && nr_host='api.eu.newrelic.com'

# NRQL through NerdGraph: prints the first result row as JSON, or nothing
function nrql() {
    local body
    body=$(jq -n --arg id "$(v newrelic_account_id)" --arg q "$1" \
        '{query: "query($id: Int!, $q: Nrql!) { actor { account(id: $id) { nrql(query: $q) { results } } } }", variables: {id: ($id|tonumber), q: $q}}')
    curl -s "https://${nr_host}/graphql" -H "API-Key: $(v newrelic_api_key)" -H 'content-type: application/json' -d "${body}" \
        | jq -c '.data.actor.account.nrql.results[0] // empty'
}

declare marker
marker=$(openssl rand -hex 6)
readonly marker

declare -r user_agent="logs-check/${marker}"

declare headers
headers=$(curl -s -o /dev/null -D - "${base_url}/api/products?logcheck=${marker}" \
    -H 'Poppy-Version: 1.0' -H 'Sec-CH-UA: "logcheck";v="1"' -H 'Sec-CH-UA-Platform: "logcheck"' -H "User-Agent: ${user_agent}")
readonly headers
declare ray
ray=$(grep -i '^cf-ray:' <<<"${headers}" | tr -d '\r' | awk '{print $2}' | cut -d- -f1)
readonly ray
[[ -n "${ray}" ]] || { echo >&2 "ERROR: no cf-ray in the response; is ${base_url} reachable and behind Cloudflare?"; exit 1; }
echo "sent request, RayID ${ray}, waiting for it in New Relic (up to ${wait_seconds}s)"

declare -i waited=0
declare row=''
while [[ ${waited} -lt ${wait_seconds} ]]; do
    row=$(nrql "SELECT count(*) AS n FROM Log WHERE RayID = '${ray}' SINCE 30 minutes ago")
    [[ -n "${row}" && $(jq -r '.n' <<<"${row}") -gt 0 ]] && break
    sleep 15
    waited=$((waited + 15))
done
[[ -n "${row}" && $(jq -r '.n' <<<"${row}") -gt 0 ]] || { echo "FAIL  record ${ray} did not reach New Relic in ${wait_seconds}s (try 'make -C tf logpush-status')"; exit 1; }
echo "ok    record ${ray} is in New Relic"

# the whole record: only its attribute NAMES are looked at (and printed with -v), never the values
declare record_keys
record_keys=$(nrql "SELECT * FROM Log WHERE RayID = '${ray}' SINCE 30 minutes ago LIMIT 1" | jq -r 'keys[]')
readonly record_keys
[[ ${opt_verbose} -eq 1 ]] && echo "${record_keys}"

declare -i failures=0
declare want
for want in 'sec-ch-ua' 'sec-ch-ua-platform' 'poppy-version' 'ClientASN' 'ClientRequestUserAgent'; do
    # a header can come back as RequestHeaders.<name> or under another prefix, so match the end of the name
    if grep -qi -e "[.]${want}\$" -e "^${want}\$" <<<"${record_keys}"; then
        echo "ok    ${want} present"
    else
        echo "FAIL  ${want} missing from the record"
        failures=$((failures + 1))
    fi
done

[[ ${failures} -eq 0 ]] || exit 1
