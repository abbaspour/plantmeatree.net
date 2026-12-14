#!/usr/bin/env bash

set -ueo pipefail

DIR="${BASH_SOURCE[0]%/*}"
[ "$DIR" = "${BASH_SOURCE[0]}" ] && DIR="."
readonly DIR

command -v curl >/dev/null || { echo >&2 "error: curl not found"; exit 3; }
command -v jq >/dev/null   || { echo >&2 "error: jq not found";   exit 3; }

function usage() {
    cat <<END >&2
USAGE: $0 [-f secrets.auto.tfvars.json] -z zone_id [-F|-S] [-v|-h]
        -f file        # credentials JSON (default tf/secrets.auto.tfvars.json)
        -z zone_id     # the Cloudflare zone id (make -C tf output zone_id)
        -F             # list the http_requests fields this zone's plan offers (default)
        -S             # show the state of the account's Logpush jobs: enabled, last delivery, last error
        -h|?           # usage
        -v             # verbose

Read-only calls to the Cloudflare API. Credentials are never printed.

eg,
     $0 -z \$(terraform -chdir=tf output -raw zone_id) -S
END
    exit "$1"
}

declare file="${DIR}/../tf/secrets.auto.tfvars.json"
declare zone_id=''
declare mode='fields'
declare opt_verbose=0

while getopts ":f:z:FShv?" opt; do
    case ${opt} in
    f) file=${OPTARG} ;;
    z) zone_id=${OPTARG} ;;
    F) mode='fields' ;;
    S) mode='status' ;;
    v) opt_verbose=1 ;;
    h) usage 0 ;;
    \?) [[ "${OPTARG}" == "?" ]] && usage 0
        echo >&2 "ERROR: illegal option -- ${OPTARG}"
        usage 1 ;;
    :) echo >&2 "ERROR: option requires an argument -- ${OPTARG}"; usage 1 ;;
    esac
done

[[ -f "${file}" ]]   || { echo >&2 "ERROR: ${file} missing"; usage 1; }
[[ -n "${zone_id}" ]] || { echo >&2 "ERROR: zone_id undefined"; usage 1; }

function v() { jq -r --arg k "$1" '.[$k] // empty' "${file}"; }

declare api="https://api.cloudflare.com/client/v4/zones/${zone_id}/logpush"
declare resp

function cf() {
    curl -s "$1" -H "X-Auth-Email: $(v cloudflare_email)" -H "X-Auth-Key: $(v cloudflare_api_key)"
}

if [[ "${mode}" == "fields" ]]; then
    resp=$(cf "${api}/datasets/http_requests/fields")
    [[ $(jq -r '.success' <<<"${resp}") == "true" ]] || { echo >&2 "ERROR: $(jq -r '[.errors[]?.message] | join("; ")' <<<"${resp}")"; exit 1; }
    jq -r '.result | to_entries | sort_by(.key)[] | if '"${opt_verbose}"' == 1 then "\(.key)\t\(.value)" else .key end' <<<"${resp}"
else
    # the job is an ACCOUNT job (a zone job is refused on a Free zone: error 1004, missing zone subscription)
    resp=$(cf "https://api.cloudflare.com/client/v4/accounts/$(v cloudflare_account_id)/logpush/jobs")
    [[ $(jq -r '.success' <<<"${resp}") == "true" ]] || { echo >&2 "ERROR: $(jq -r '[.errors[]?.message] | join("; ")' <<<"${resp}")"; exit 1; }
    # the destination carries the ingest key, so it is not shown
    jq -r '.result[] | "\(.name)\tdataset=\(.dataset)\tenabled=\(.enabled)\tlast_complete=\(.last_complete // "never")\tlast_error=\(.last_error // "none")\terror=\(.error_message // "none")"' <<<"${resp}"
fi
