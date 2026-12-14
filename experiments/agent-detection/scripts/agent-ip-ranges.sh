#!/usr/bin/env bash

set -ueo pipefail

DIR="${BASH_SOURCE[0]%/*}"
[ "$DIR" = "${BASH_SOURCE[0]}" ] && DIR="."
readonly DIR

command -v curl >/dev/null || { echo >&2 "error: curl not found"; exit 3; }
command -v jq >/dev/null   || { echo >&2 "error: jq not found";   exit 3; }

function usage() {
    cat <<END >&2
USAGE: $0 [-a agents.json] [-o ip-ranges.json] [-v|-h]
        -a file        # agent rules (default tf/agents/agents.json): where the vendor IP lists are named
        -o file        # output (default tf/agents/ip-ranges.json)
        -h|?           # usage
        -v             # verbose: also print the count of each list

Downloads the IP lists the agent vendors publish (Google's user-triggered-agents.json, Anthropic's SAIL file) and adds the
static lists named in agents.json. Writes them as integer IPv4 ranges (the transformer SQL has no CIDR function) and as exact
IPv6 addresses. An IPv6 range with more than 8 host bits is not written (it would need too many addresses) and is reported.
Nothing here is secret: the lists are public and the output is committed.

eg,
     $0 -v
END
    exit "$1"
}

declare agents_file="${DIR}/../tf/agents/agents.json"
declare out_file="${DIR}/../tf/agents/ip-ranges.json"
declare opt_verbose=0

while getopts ":a:o:hv?" opt; do
    case ${opt} in
    a) agents_file=${OPTARG} ;;
    o) out_file=${OPTARG} ;;
    v) opt_verbose=1 ;;
    h) usage 0 ;;
    \?) [[ "${OPTARG}" == "?" ]] && usage 0
        echo >&2 "ERROR: illegal option -- ${OPTARG}"
        usage 1 ;;
    :) echo >&2 "ERROR: option requires an argument -- ${OPTARG}"; usage 1 ;;
    esac
done

[[ -f "${agents_file}" ]] || { echo >&2 "ERROR: ${agents_file} missing"; usage 1; }

# CIDR text -> JSON array of strings, one per line in, so a list is a plain `jq -R . | jq -s .`
function to_array() { jq -R . | jq -s .; }

# Google: {"prefixes":[{"ipv4Prefix":"..."} | {"ipv6Prefix":"..."}]}
function google_cidrs() {
    local body
    body=$(curl -sf "$1") || { echo >&2 "ERROR: could not fetch $1"; return 1; }
    jq -r '.prefixes[] | (.ipv4Prefix // .ipv6Prefix)' <<<"${body}"
}

# Anthropic SAIL (TOML): every quoted string that looks like an address or a prefix
function sail_cidrs() {
    local body
    body=$(curl -sf "$1") || { echo >&2 "ERROR: could not fetch $1"; return 1; }
    grep -Eo '"([0-9]{1,3}[.]){3}[0-9]{1,3}(/[0-9]{1,2})?"|"[0-9a-fA-F:]*:[0-9a-fA-F:]*(/[0-9]{1,3})?"' <<<"${body}" | tr -d '"' || true
}

declare google_url claude_url
google_url=$(jq -r '.ip_sources["google-agent"]' "${agents_file}")
claude_url=$(jq -r '.ip_sources["claude-agent"]' "${agents_file}")
readonly google_url claude_url

declare google claude
google=$(google_cidrs "${google_url}" | to_array)
claude=$(sail_cidrs "${claude_url}" | to_array)
readonly google claude

declare ranges
ranges=$(jq -n --argjson google "${google}" --argjson claude "${claude}" \
    --slurpfile agents "${agents_file}" --arg fetched "$(date -u +%F)" '
def ip2int: split(".") | map(tonumber) | .[0] * 16777216 + .[1] * 65536 + .[2] * 256 + .[3];
def cidr4: split("/") as $p | (($p[1] // "32") | tonumber) as $l | pow(2; 32 - $l) as $sz
  | ($p[0] | ip2int) as $n | ((($n / $sz) | floor) * $sz) as $s | [$s, $s + $sz - 1];
def hexval: explode | reduce .[] as $c (0; . * 16 + (if $c >= 97 then $c - 87 elif $c >= 65 then $c - 55 else $c - 48 end));
def groups6: (if contains("::")
    then (split("::") | (.[0] | if . == "" then [] else split(":") end) as $a | (.[1] | if . == "" then [] else split(":") end) as $b
          | $a + ([range(0; 8 - ($a | length) - ($b | length))] | map("0")) + $b)
    else split(":") end) | map(if . == "" then 0 else hexval end);
def hexs: ["0","1","2","3","4","5","6","7","8","9","a","b","c","d","e","f"] as $d
  | if . < 16 then $d[.] else ((. / 16 | floor) | hexs) + $d[. % 16] end;
# RFC 5952: the longest run of two or more zero groups becomes "::"
def fmt6: . as $g
  | (reduce range(0; 8) as $i ({best: 0, bs: -1, cur: 0, cs: -1};
      if $g[$i] == 0
      then (if .cur == 0 then .cs = $i else . end) | .cur += 1 | (if .cur > .best then .best = .cur | .bs = .cs else . end)
      else .cur = 0 end)) as $r
  | if $r.best < 2 then ($g | map(hexs) | join(":"))
    else (($g[0:$r.bs] | map(hexs) | join(":")) + "::" + ($g[($r.bs + $r.best):] | map(hexs) | join(":"))) end;
# only the last group varies when there are at most 8 host bits
def cidr6: split("/") as $p | (($p[1] // "128") | tonumber) as $l | (128 - $l) as $h
  | if $h > 8 then {drop: .}
    else ($p[0] | groups6) as $g | pow(2; $h) as $n | ((($g[7] / $n) | floor) * $n) as $base
      | {addrs: [range(0; $n) | ($g[0:7] + [$base + .]) | fmt6]} end;
def conv: (map(select(contains(":") | not) | cidr4) | unique) as $v4
  | (map(select(contains(":")) | cidr6)) as $v6
  | {ipv4: $v4, ipv6: ($v6 | map(.addrs // empty) | add // [] | unique), dropped: ($v6 | map(.drop // empty))};
($agents[0].static_ip_lists | with_entries(.value = (.value.ipv4 + (.value.ipv6 // [])))) as $static
| {fetched: $fetched,
   sources: ($agents[0].ip_sources + ($agents[0].static_ip_lists | with_entries(.value = .value.source))),
   lists: ({"google-agent": $google, "claude-agent": $claude} + $static | with_entries(.value |= conv))}')
readonly ranges

# a list that came back empty means the vendor changed its format: keep the old file
declare empty
empty=$(jq -r '.lists | to_entries[] | select((.value.ipv4 | length) + (.value.ipv6 | length) == 0) | .key' <<<"${ranges}")
readonly empty
[[ -z "${empty}" ]] || { echo >&2 "ERROR: no addresses found for: ${empty} (the vendor's file format may have changed); ${out_file} not written"; exit 1; }

declare dropped
dropped=$(jq -r '.lists | to_entries[] | select((.value.dropped | length) > 0) | "\(.key): \(.value.dropped | join(" "))"' <<<"${ranges}")
readonly dropped
[[ -z "${dropped}" ]] || echo >&2 "WARNING: IPv6 ranges too large to list, not matched by address (left to the ASN signal): ${dropped}"

jq 'del(.lists[].dropped)' <<<"${ranges}" > "${out_file}.new"
mv "${out_file}.new" "${out_file}"

[[ ${opt_verbose} -eq 1 ]] && jq -r '.lists | to_entries[] | "\(.key)\tipv4 ranges=\(.value.ipv4 | length)\tipv6 addresses=\(.value.ipv6 | length)"' "${out_file}"
echo "wrote ${out_file}"
exit 0
