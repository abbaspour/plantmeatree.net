#!/usr/bin/env bash

set -ueo pipefail

DIR="${BASH_SOURCE[0]%/*}"
[ "$DIR" = "${BASH_SOURCE[0]}" ] && DIR="."
readonly DIR

command -v jq >/dev/null        || { echo >&2 "error: jq not found";        exit 3; }
command -v openssl >/dev/null   || { echo >&2 "error: openssl not found";   exit 3; }
command -v terraform >/dev/null || { echo >&2 "error: terraform not found"; exit 3; }

function usage() {
    cat <<END >&2
USAGE: $0 [-a app] [-f tfvars.json] [-t terraform_dir] [-v|-h]
        -a app         # all (default), www or auth-proxy: which Worker to set secrets for
        -f file        # credentials JSON (default tf/secrets.auto.tfvars.json)
        -t dir         # Terraform directory (default tf)
        -h|?           # usage
        -v             # verbose: print secret NAMES as they are set (never values)

Sets the Worker secrets for www and auth-proxy:
    www          STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, RESEND_API_KEY, ORDER_LINK_SECRET, IP_HASH_SALT, UCP_SIGNING_KEY,
                 MCP_OBO_CLIENT_SECRET, MCP_GUEST_CLIENT_SECRET
    auth-proxy   CNAME_API_KEY
The random secrets are generated once and never replaced (replacing ORDER_LINK_SECRET would break every
signed order link already emailed; replacing UCP_SIGNING_KEY changes the key platforms verify us with). Values go through stdin, not the command line. Deploy the Workers first.

eg,
     $0 -v
END
    exit "$1"
}

declare file="${DIR}/../tf/secrets.auto.tfvars.json"
declare tf_dir="${DIR}/../tf"
declare opt_verbose=0
declare app=all

while getopts ":a:f:t:hv?" opt; do
    case ${opt} in
    a) app=${OPTARG} ;;
    f) file=${OPTARG} ;;
    t) tf_dir=${OPTARG} ;;
    v) opt_verbose=1 ;;
    h) usage 0 ;;
    \?) [[ "${OPTARG}" == "?" ]] && usage 0
        echo >&2 "ERROR: illegal option -- ${OPTARG}"
        usage 1 ;;
    :) echo >&2 "ERROR: option requires an argument -- ${OPTARG}"; usage 1 ;;
    esac
done

[[ -f "${file}" ]] || { echo >&2 "ERROR: ${file} missing; create it from tf/secrets.auto.tfvars.json.example (see README.md)"; usage 1; }
[[ -f "${DIR}/../apps/www/wrangler.jsonc" ]] || { echo >&2 "ERROR: run: make -C apps config"; exit 1; }

[[ "${app}" =~ ^(all|www|auth-proxy)$ ]] || { echo >&2 "ERROR: -a must be all, www or auth-proxy"; usage 1; }

# put <app> <name> <value>
function put() {
    printf '%s' "$3" | "${DIR}/with-cf-env.sh" -f "${file}" -- \
        pnpm --dir "${DIR}/../apps/$1" exec wrangler secret put "$2" >/dev/null
    [[ ${opt_verbose} -eq 1 ]] && echo "set $1 $2"
    return 0
}

# exists <app> <name>
function exists() {
    "${DIR}/with-cf-env.sh" -f "${file}" -- \
        pnpm --dir "${DIR}/../apps/$1" exec wrangler secret list --format json 2>/dev/null | jq -e --arg n "$2" 'any(.[]; .name == $n)' >/dev/null
}

if [[ "${app}" == "all" || "${app}" == "www" ]]; then
    declare stripe_key
    stripe_key=$(jq -r '.stripe_secret_key' "${file}")
    [[ "${stripe_key}" =~ ^(sk|rk)_test_ ]] || { echo >&2 "ERROR: refusing to push a Stripe key that is not a test key"; exit 1; }
    put www STRIPE_SECRET_KEY "${stripe_key}"
    put www STRIPE_WEBHOOK_SECRET "$(terraform -chdir="${tf_dir}" output -raw stripe_webhook_secret)"
    put www RESEND_API_KEY "$(jq -r '.resend_api_key' "${file}")"
    # The MCP server's two Auth0 clients: token exchange for signed-in people, anonymous sessions for guests
    put www MCP_OBO_CLIENT_SECRET "$(terraform -chdir="${tf_dir}" output -raw mcp_obo_client_secret)"
    put www MCP_GUEST_CLIENT_SECRET "$(terraform -chdir="${tf_dir}" output -raw mcp_guest_client_secret)"
    # The UCP signing key is a private JWK, made here and never shown
    if exists www UCP_SIGNING_KEY; then
        [[ ${opt_verbose} -eq 1 ]] && echo "kept www UCP_SIGNING_KEY (already set)"
    else
        put www UCP_SIGNING_KEY "$("${DIR}/ucp-key.sh")"
    fi
    for name in ORDER_LINK_SECRET IP_HASH_SALT; do
        if exists www "${name}"; then
            [[ ${opt_verbose} -eq 1 ]] && echo "kept www ${name} (already set)"
        else
            put www "${name}" "$(openssl rand -hex 32)"
        fi
    done
fi

# The proxy's key comes from Terraform (Auth0 generated it), not from your credentials file
if [[ "${app}" == "all" || "${app}" == "auth-proxy" ]]; then
    put auth-proxy CNAME_API_KEY "$(terraform -chdir="${tf_dir}" output -raw custom_domain_cname_api_key)"
fi
echo "secrets pushed"
