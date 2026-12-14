#!/usr/bin/env bash

set -ueo pipefail

DIR="${BASH_SOURCE[0]%/*}"
[ "$DIR" = "${BASH_SOURCE[0]}" ] && DIR="."
readonly DIR

command -v jq >/dev/null || { echo >&2 "error: jq not found"; exit 3; }

function usage() {
    cat <<END >&2
USAGE: $0 -c web_client_id -d company_domain -r api_audience [-r api_audience ...] [-f tfvars.json] [-x] [-v|-h]
        -c client_id   # the web (SPA) client that may host an agent's joined browser
        -d domain      # company domain Poppy agents trust, eg www.plantmeatree.net
        -r audience    # API identifier to publish to personal agents (repeatable, max 5)
        -f file        # credentials JSON (default tf/secrets.auto.tfvars.json)
        -x             # strict: exit 1 if any setting is refused (default: warn and carry on)
        -h|?           # usage
        -v             # verbose

Applies the Auth0 settings the Terraform provider does not have yet. Each call is an idempotent PATCH.
A setting the tenant refuses (an early-access feature that is not enabled for it) is reported as PENDING;
run again once Auth0 has enabled it.

eg,
     $0 -c XMpjqOvOlo4n -d www.plantmeatree.net -r https://www.plantmeatree.net -r https://www.plantmeatree.net/mcp
END
    exit "$1"
}

declare mgmt="${DIR}/auth0-mgmt.sh"
declare file=''
declare client_id=''
declare company_domain=''
declare -a audiences=()
declare opt_strict=0
declare opt_verbose=0

while getopts ":c:d:r:f:xhv?" opt; do
    case ${opt} in
    c) client_id=${OPTARG} ;;
    d) company_domain=${OPTARG} ;;
    r) audiences+=("${OPTARG}") ;;
    f) file=${OPTARG} ;;
    x) opt_strict=1 ;;
    v) opt_verbose=1 ;;
    h) usage 0 ;;
    \?) [[ "${OPTARG}" == "?" ]] && usage 0
        echo >&2 "ERROR: illegal option -- ${OPTARG}"
        usage 1 ;;
    :) echo >&2 "ERROR: option requires an argument -- ${OPTARG}"; usage 1 ;;
    esac
done

[[ -n "${client_id}" ]]       || { echo >&2 "ERROR: client_id undefined (-c)"; usage 1; }
[[ -n "${company_domain}" ]]  || { echo >&2 "ERROR: company domain undefined (-d)"; usage 1; }
[[ ${#audiences[@]} -gt 0 ]]  || { echo >&2 "ERROR: at least one API audience (-r)"; usage 1; }

declare -a mgmt_args=()
[[ -n "${file}" ]] && mgmt_args+=(-f "${file}")

declare -i refused=0

# patch <label> <path> <json>: run one PATCH and say what happened
function patch() {
    local label=$1 path=$2 body=$3 out rc=0
    out=$("${mgmt}" "${mgmt_args[@]}" -X PATCH -d "${body}" "${path}" 2>&1) || rc=$?
    if [[ ${rc} -eq 0 ]]; then
        echo "ok       ${label}"
    else
        refused=$((refused + 1))
        echo "PENDING  ${label}: $(jq -r '.message // .error // "refused"' <<<"${out}" 2>/dev/null || echo refused)"
    fi
    [[ ${opt_verbose} -eq 1 ]] && echo >&2 "${out}"
    return 0
}

# 1. Tenant: the company domain agents must find in Auth0's protected_resources, and iss in responses
declare tenant_body
tenant_body=$(jq -n --arg d "${company_domain}" \
    '{personal_agent_protocol_company_domains:[$d], authorization_response_iss_parameter_supported:true}')
patch "tenant: company domain ${company_domain}, iss in authorization responses" tenants/settings "${tenant_body}"

# 2. Web client: let an agent's browser join (first-party clients only)
patch "client ${client_id}: allow_personal_agent_browser_join" "clients/${client_id}" '{"allow_personal_agent_browser_join":true}'

# 3. APIs: list in protected_resources, and put the agent in the access token's act claim
declare aud id
for aud in "${audiences[@]}"; do
    id=$("${mgmt}" "${mgmt_args[@]}" resource-servers -q 'per_page=100' | jq -r --arg a "${aud}" '.[] | select(.identifier == $a) | .id')
    [[ -n "${id}" ]] || { echo >&2 "ERROR: no API with identifier ${aud}"; exit 1; }
    patch "api ${aud}: available to personal agents" "resource-servers/${id}" '{"use_for_personal_agent_protocol":true}'
    patch "api ${aud}: agent_subject_claims=auth0-v1" "resource-servers/${id}" '{"agent_subject_claims":"auth0-v1"}'
done

if [[ ${refused} -gt 0 ]]; then
    echo "${refused} setting(s) pending: the tenant has not been enabled for them yet."
    [[ ${opt_strict} -eq 1 ]] && exit 1
fi
exit 0
