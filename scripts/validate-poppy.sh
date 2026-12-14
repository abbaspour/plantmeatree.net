#!/usr/bin/env bash

set -ueo pipefail

DIR="${BASH_SOURCE[0]%/*}"
[ "$DIR" = "${BASH_SOURCE[0]}" ] && DIR="."
readonly DIR

command -v node >/dev/null || { echo >&2 "error: node not found"; exit 3; }
command -v curl >/dev/null || { echo >&2 "error: curl not found"; exit 3; }

function usage() {
    cat <<END >&2
USAGE: $0 [-u url] [-m milestone] [-k validator] [-i] [-v|-h]
        -u url         # the site to check (default https://www.plantmeatree.net)
        -m milestone   # foundation | interfaces | sign-in | extensions | all (default interfaces)
        -k validator   # the Poppy kit's validate/index.ts (default \$POPPY_VALIDATOR, else the copy under ~/project/pg/poppy)
        -i             # set up the test Personal Agent: make its keys, and put the two files it needs under apps/web/public/poppy-test
        -h|?           # usage
        -v             # verbose

Runs the Personal Agent Protocol kit's validator against a deployed site. It acts as a Personal Agent, so the site must be able to
fetch its client metadata over HTTPS: run with -i once, deploy (make -C apps deploy), then run again without it. The validator's
files stay in .poppy-run/, which git ignores. It starts real Sessions on the site, and a few test reports at /poppy/feedback.

eg,
     $0 -i
     $0 -m interfaces
END
    exit "$1"
}

declare url='https://www.plantmeatree.net'
declare milestone='interfaces'
declare validator="${POPPY_VALIDATOR:-${HOME}/project/pg/poppy/personal-agent-protocol/kit/company/validate/index.ts}"
declare opt_init=0

while getopts ":u:m:k:ihv?" opt; do
    case ${opt} in
    u) url=${OPTARG%/} ;;
    m) milestone=${OPTARG} ;;
    k) validator=${OPTARG} ;;
    i) opt_init=1 ;;
    v) set -x ;;
    h) usage 0 ;;
    \?) [[ "${OPTARG}" == "?" ]] && usage 0
        echo >&2 "ERROR: illegal option -- ${OPTARG}"
        usage 1 ;;
    :) echo >&2 "ERROR: option requires an argument -- ${OPTARG}"; usage 1 ;;
    esac
done

[[ -f "${validator}" ]] || { echo >&2 "ERROR: validator not found: ${validator}"; usage 1; }

# the validator runs TypeScript directly, which needs Node 22.18 or later
declare node_version
node_version=$(node -p 'process.versions.node')
readonly node_version
[[ "$(printf '22.18.0\n%s\n' "${node_version}" | sort -V | head -n1)" == "22.18.0" ]] \
    || { echo >&2 "error: node ${node_version} is too old; the validator needs 22.18 or later"; exit 3; }

declare -r run_dir="${DIR}/../.poppy-run"
declare -r served_dir="${DIR}/../apps/web/public/poppy-test"
mkdir -p "${run_dir}"
cd "${run_dir}"

if [[ ${opt_init} -eq 1 ]]; then
    node "${validator}" keygen --base-url "${url}/poppy-test"
    mkdir -p "${served_dir}"
    cp .poppy/agent.json .poppy/jwks.json "${served_dir}/"
    echo "Copied agent.json and jwks.json to apps/web/public/poppy-test/. Deploy (make -C apps deploy), then run this again without -i."
    exit 0
fi

[[ -d .poppy ]] || { echo >&2 "ERROR: no test Personal Agent yet; run $0 -i first"; exit 1; }

# the validator checks the hosted files against .poppy/ itself, but a missing file is clearer said here
for f in agent.json jwks.json; do
    [[ "$(curl -s -o /dev/null -w '%{http_code}' "${url}/poppy-test/${f}" || true)" == "200" ]] \
        || { echo >&2 "ERROR: ${url}/poppy-test/${f} isn't served; deploy it first (make -C apps deploy)"; exit 1; }
done

node "${validator}" check "${url}" --milestone "${milestone}"
