#!/usr/bin/env bash

set -ueo pipefail

DIR="${BASH_SOURCE[0]%/*}"
[ "$DIR" = "${BASH_SOURCE[0]}" ] && DIR="."
readonly DIR

command -v curl >/dev/null || { echo >&2 "error: curl not found"; exit 3; }
command -v jq >/dev/null   || { echo >&2 "error: jq not found";   exit 3; }

function usage() {
    cat <<END >&2
USAGE: $0 [-f tfvars.json] [-X method] [-d json] [-q query] [-S] [-v|-h] path
        -f file        # credentials JSON (default tf/secrets.auto.tfvars.json)
        -X method      # GET (default), POST, PATCH, PUT or DELETE
        -d json        # request body ('-' reads stdin)
        -q query       # extra query string, eg per_page=100
        -S             # show secrets (client_secret, signing_keys, ...); redacted by default
        -h|?           # usage
        -v             # verbose: print method, URL and HTTP status to stderr
        path           # Management API path below /api/v2/, eg clients

Calls the Auth0 Management API with a client-credentials token and prints the JSON response.
Options may come before or after the path. Exit 0 on 2xx, 22 on any other status (the body is still printed).

eg,
     $0 tenants/settings
     $0 -X PATCH -d '{"friendly_name":"plantmeatree"}' tenants/settings
END
    exit "$1"
}

declare file="${DIR}/../tf/secrets.auto.tfvars.json"
declare method='GET'
declare body=''
declare query=''
declare opt_verbose=0
declare path=''
declare opt_secrets=0

while [[ $# -gt 0 ]]; do
    OPTIND=1
    while getopts ":f:X:d:q:Shv?" opt; do
        case ${opt} in
        f) file=${OPTARG} ;;
        X) method=${OPTARG} ;;
        d) body=${OPTARG} ;;
        q) query=${OPTARG} ;;
        S) opt_secrets=1 ;;
        v) opt_verbose=1 ;;
        h) usage 0 ;;
        \?) [[ "${OPTARG}" == "?" ]] && usage 0
            echo >&2 "ERROR: illegal option -- ${OPTARG}"
            usage 1 ;;
        :) echo >&2 "ERROR: option requires an argument -- ${OPTARG}"; usage 1 ;;
        esac
    done
    shift $((OPTIND - 1))
    if [[ $# -gt 0 ]]; then path=$1; shift; fi
done

[[ -n "${path}" ]]  || { echo >&2 "ERROR: path undefined"; usage 1; }
[[ -f "${file}" ]]  || { echo >&2 "ERROR: ${file} missing; create it from tf/secrets.auto.tfvars.json.example (see README.md)"; usage 1; }
[[ "${body}" == "-" ]] && body=$(cat)

declare domain client_id client_secret
domain=$(jq -r '.auth0_domain' "${file}")
client_id=$(jq -r '.auth0_client_id' "${file}")
client_secret=$(jq -r '.auth0_client_secret' "${file}")

declare token_body
token_body=$(jq -n --arg c "${client_id}" --arg s "${client_secret}" --arg a "https://${domain}/api/v2/" \
    '{grant_type:"client_credentials",client_id:$c,client_secret:$s,audience:$a}')
declare access_token
access_token=$(curl -s -X POST "https://${domain}/oauth/token" -H 'content-type: application/json' -d "${token_body}" \
    | jq -r '.access_token // empty')
[[ -n "${access_token}" ]] || { echo >&2 "ERROR: could not get a Management API token for ${domain}"; exit 1; }

declare url="https://${domain}/api/v2/${path}"
[[ -n "${query}" ]] && url="${url}?${query}"

declare -a args=(-s -X "${method}" -H "Authorization: Bearer ${access_token}" -w '\n%{http_code}')
[[ -n "${body}" ]] && args+=(-H 'content-type: application/json' --data "${body}")

declare raw
raw=$(curl "${args[@]}" --url "${url}")
declare status=${raw##*$'\n'}
declare payload=${raw%$'\n'*}
[[ ${opt_verbose} -eq 1 ]] && echo >&2 "${method} ${url} -> ${status}"

declare redact='walk(if type == "object" then del(.client_secret, .signing_keys, .signing_secret, .cname_api_key, .client_secret_wo) else . end)'
[[ ${opt_secrets} -eq 1 ]] && redact='.'
if [[ -n "${payload}" ]]; then jq "${redact}" <<<"${payload}" 2>/dev/null || echo "${payload}"; fi
[[ "${status}" =~ ^2 ]] || exit 22
