#!/usr/bin/env bash

set -ueo pipefail

DIR="${BASH_SOURCE[0]%/*}"
[ "$DIR" = "${BASH_SOURCE[0]}" ] && DIR="."
readonly DIR

command -v curl >/dev/null || { echo >&2 "error: curl not found"; exit 3; }
command -v jq >/dev/null   || { echo >&2 "error: jq not found";   exit 3; }

function usage() {
    cat <<END >&2
USAGE: $0 [-f secrets.auto.tfvars.json] [-s sql_file] [-T fixtures.json] [-A job_id] [-n name] [-S] [-v|-h]
        -f file        # credentials JSON (default tf/secrets.auto.tfvars.json)
        -s file        # the transformer SQL (default: the TRANSFORMER_SQL environment variable)
        -T fixtures    # run each fixture through Cloudflare's preview endpoint (nothing is saved); exit 1 if any fails
        -A job_id      # after the fixtures pass, create or update the transformer and attach it to this ACCOUNT Logpush job
        -n name        # the transformer's name (default plantmeatree-agent-detect)
        -S             # show the transformer and the job it is attached to
        -h|?           # usage
        -v             # verbose: print the output record of each fixture

A Logpush job has a filter or a transformer, not both: attaching clears the job's filter in the same call. A transformer that
fails at run time drops its batches, so -A never changes anything unless -T passed first (the fixtures are required with -A).
Credentials are never printed.

eg,
     TRANSFORMER_SQL="\$(make -s -C tf transformer-sql)" $0 -T tf/agents/fixtures.json
     $0 -S
END
    exit "$1"
}

declare file="${DIR}/../tf/secrets.auto.tfvars.json"
declare sql_file=''
declare fixtures=''
declare job_id=''
declare name='plantmeatree-agent-detect'
declare mode='test'
declare opt_verbose=0

while getopts ":f:s:T:A:n:Shv?" opt; do
    case ${opt} in
    f) file=${OPTARG} ;;
    s) sql_file=${OPTARG} ;;
    T) fixtures=${OPTARG} ;;
    A) job_id=${OPTARG} ;;
    n) name=${OPTARG} ;;
    S) mode='status' ;;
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

declare account_id
account_id=$(v cloudflare_account_id)
readonly account_id
[[ -n "${account_id}" ]] || { echo >&2 "ERROR: cloudflare_account_id missing from ${file}"; exit 1; }
declare -r api="https://api.cloudflare.com/client/v4/accounts/${account_id}/logpush"

# cf METHOD URL [JSON_BODY]: the response body; stops with the API's error message unless it succeeded
function cf() {
    local method=$1 url=$2 body=${3:-}
    local -a args=(-s -X "${method}" "${url}" -H "X-Auth-Email: $(v cloudflare_email)" -H "X-Auth-Key: $(v cloudflare_api_key)")
    [[ -n "${body}" ]] && args+=(-H 'content-type: application/json' --data "${body}")
    local resp
    resp=$(curl "${args[@]}")
    if [[ $(jq -r '.success // false' <<<"${resp}" 2>/dev/null || echo false) != "true" ]]; then
        echo >&2 "ERROR: ${method} ${url##*/client/v4/} failed: $(jq -r '[.errors[]? | "\(.code): \(.message)"] | join("; ")' <<<"${resp}" 2>/dev/null || echo 'not JSON')"
        return 1
    fi
    printf '%s' "${resp}"
}

# the transformer id for ${name}, or nothing
function transformer_id() {
    cf GET "${api}/transformers" | jq -r --arg n "${name}" '[.result[]? | select(.name == $n)][0].id // empty'
}

if [[ "${mode}" == 'status' ]]; then
    declare id
    id=$(transformer_id)
    [[ -n "${id}" ]] || { echo "no transformer named ${name}"; exit 0; }
    cf GET "${api}/transformers/${id}" | jq -r '.result | "transformer \(.id)\t\(.name)\tdataset=\(.dataset)\tupdated=\(.updated_at)\tattached to: \([.associated_jobs[]? | "\(.id) (\(.name))"] | join(", ") | if . == "" then "no job" else . end)"'
    cf GET "${api}/transformers/${id}/versions" | jq -r '"versions: \(.result | length)"' || true
    exit 0
fi

# ---------------------------------------------------------------- the SQL
declare sql=''
if [[ -n "${sql_file}" ]]; then
    [[ -f "${sql_file}" ]] || { echo >&2 "ERROR: ${sql_file} missing"; usage 1; }
    sql=$(cat "${sql_file}")
else
    sql=${TRANSFORMER_SQL:-}
fi
readonly sql
[[ -n "${sql}" ]] || { echo >&2 "ERROR: no SQL (set TRANSFORMER_SQL or pass -s)"; usage 1; }
[[ ${#sql} -lt 32768 ]] || { echo >&2 "ERROR: the SQL is ${#sql} bytes, over Cloudflare's 32 KB limit"; exit 1; }
[[ -z "${job_id}" || -n "${fixtures}" ]] || { echo >&2 "ERROR: -A needs -T: never attach SQL that was not tested"; usage 1; }

# ---------------------------------------------------------------- fixtures (the preview endpoint saves nothing)
if [[ -n "${fixtures}" ]]; then
    [[ -f "${fixtures}" ]] || { echo >&2 "ERROR: ${fixtures} missing"; usage 1; }
    declare -i total failed=0 i
    total=$(jq '.cases | length' "${fixtures}")
    for ((i = 0; i < total; i++)); do
        declare case_name case_input case_expect body resp got
        case_name=$(jq -r ".cases[${i}].name" "${fixtures}")
        # the record is the fixture's "base" with the case's own fields on top (top level only: RequestHeaders replaces whole)
        case_input=$(jq -c ".base + .cases[${i}].input" "${fixtures}")
        case_expect=$(jq -c ".cases[${i}].expect" "${fixtures}")
        body=$(jq -n --arg sql "${sql}" --argjson input "${case_input}" '{sql: $sql, input: $input}')
        if ! resp=$(cf POST "${api}/transformers/preview" "${body}"); then
            echo "FAIL  ${case_name}: the preview endpoint refused the SQL (see the error above)"
            failed=$((failed + 1))
            # one refusal means every case would be refused the same way
            break
        fi
        got=$(jq -c '(.result // [])[0] // null' <<<"${resp}")
        [[ ${opt_verbose} -eq 1 ]] && echo "      ${case_name}: $(jq -c 'if . == null then null else {AgentName, AgentConfidence, AgentEvidence} end' <<<"${got}")"
        # filtered: true means the record must be dropped. Otherwise each expected key must equal the output's (null equals absent);
        # "evidence" is a list of items that must all appear in AgentEvidence.
        # The record and the expectation go in on stdin, not as --argjson: on some machines a process whose command line holds a
        # product name from the fixtures is killed by endpoint security, and it would take the whole test run with it.
        if printf '{"got":%s,"expect":%s}' "${got}" "${case_expect}" | jq -e '
            .got as $got | .expect |
            if .filtered == true then $got == null
            else $got != null
              and ((has("AgentName") | not) or ($got.AgentName == .AgentName))
              and ((has("AgentConfidence") | not) or ($got.AgentConfidence == .AgentConfidence))
              and ((((.evidence // []) - ($got.AgentEvidence // "" | split(","))) | length) == 0)
            end' >/dev/null; then
            echo "ok    ${case_name}"
        else
            echo "FAIL  ${case_name}: expected ${case_expect}, got $(jq -c 'if . == null then "no record (filtered out)" else {AgentName, AgentConfidence, AgentEvidence} end' <<<"${got}")"
            failed=$((failed + 1))
        fi
    done
    echo "${total} fixtures, ${failed} failed"
    [[ ${failed} -eq 0 ]] || exit 1
fi

[[ -n "${job_id}" ]] || exit 0

# ---------------------------------------------------------------- create or update, then attach
declare id
id=$(transformer_id)
declare description='Labels each http_requests record with the personal agent it looks like (AgentName, AgentConfidence, AgentEvidence). Managed by Terraform (tf/cloudflare-logpush-transformer.tf).'
declare payload
payload=$(jq -n --arg name "${name}" --arg code "${sql}" --arg description "${description}" '{name: $name, code: $code, description: $description}')
readonly payload

if [[ -z "${id}" ]]; then
    resp=$(cf POST "${api}/transformers" "${payload}")
    id=$(jq -r '.result.id' <<<"${resp}")
    echo "created transformer ${id} (${name})"
else
    # a PUT makes a new version, so leave it alone when the SQL is the same
    current=$(cf GET "${api}/transformers/${id}/content" | jq -r '.result.content // .result // ""')
    if [[ "${current}" == "${sql}" ]]; then
        echo "transformer ${id} (${name}) already holds this SQL"
    else
        cf PUT "${api}/transformers/${id}" "${payload}" >/dev/null
        echo "updated transformer ${id} (${name}): a new version"
    fi
fi

cf PUT "${api}/jobs/${job_id}" "$(jq -n --argjson id "${id}" '{filter: "", transformer_id: $id}')" >/dev/null
echo "attached transformer ${id} to Logpush job ${job_id} (its filter is cleared: the zone test is in the SQL)"
exit 0
