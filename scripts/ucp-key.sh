#!/usr/bin/env bash

set -ueo pipefail

DIR="${BASH_SOURCE[0]%/*}"
[ "$DIR" = "${BASH_SOURCE[0]}" ] && DIR="."
readonly DIR

command -v node >/dev/null || { echo >&2 "error: node not found"; exit 3; }

function usage() {
    cat <<END >&2
USAGE: $0 [-h]
        -h|?           # usage

Prints a new ES256 (P-256) private key as a JWK on one line: the business's UCP signing key. It is the value of
the UCP_SIGNING_KEY Worker secret (push-secrets.sh makes one and sets it, once). The public half and its kid are
published in /.well-known/ucp, so nothing else needs configuring. Keep the output out of the repo and the logs.

eg,
     $0 > /dev/null
END
    exit "$1"
}

while getopts ":h?" opt; do
    case ${opt} in
    h) usage 0 ;;
    \?) [[ "${OPTARG}" == "?" ]] && usage 0
        echo >&2 "ERROR: illegal option -- ${OPTARG}"
        usage 1 ;;
    esac
done

node --input-type=module -e '
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
console.log(JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey)));
'
