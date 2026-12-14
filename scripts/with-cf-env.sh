#!/usr/bin/env bash

set -ueo pipefail

DIR="${BASH_SOURCE[0]%/*}"
[ "$DIR" = "${BASH_SOURCE[0]}" ] && DIR="."
readonly DIR

command -v jq >/dev/null || { echo >&2 "error: jq not found"; exit 3; }

function usage() {
    cat <<END >&2
USAGE: $0 [-f tfvars.json] [-h] -- command [args...]
        -f file        # credentials JSON (default tf/secrets.auto.tfvars.json)
        -h|?           # usage

Runs a command with CLOUDFLARE_EMAIL, CLOUDFLARE_API_KEY and CLOUDFLARE_ACCOUNT_ID in its environment,
so wrangler can authenticate without the credentials appearing on any command line.

eg,
     $0 -- pnpm exec wrangler deploy
END
    exit "$1"
}

declare file="${DIR}/../tf/secrets.auto.tfvars.json"

while getopts ":f:h?" opt; do
    case ${opt} in
    f) file=${OPTARG} ;;
    h) usage 0 ;;
    \?) [[ "${OPTARG}" == "?" ]] && usage 0
        echo >&2 "ERROR: illegal option -- ${OPTARG}"
        usage 1 ;;
    :) echo >&2 "ERROR: option requires an argument -- ${OPTARG}"; usage 1 ;;
    esac
done
shift $((OPTIND - 1))

[[ $# -gt 0 ]]    || { echo >&2 "ERROR: no command given"; usage 1; }
[[ -f "${file}" ]] || { echo >&2 "ERROR: ${file} missing; create it from tf/secrets.auto.tfvars.json.example (see README.md)"; usage 1; }

CLOUDFLARE_EMAIL=$(jq -r '.cloudflare_email' "${file}")
CLOUDFLARE_API_KEY=$(jq -r '.cloudflare_api_key' "${file}")
CLOUDFLARE_ACCOUNT_ID=$(jq -r '.cloudflare_account_id' "${file}")
export CLOUDFLARE_EMAIL CLOUDFLARE_API_KEY CLOUDFLARE_ACCOUNT_ID

exec "$@"
