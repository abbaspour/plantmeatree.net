#!/usr/bin/env bash

set -ueo pipefail

DIR="${BASH_SOURCE[0]%/*}"
[ "$DIR" = "${BASH_SOURCE[0]}" ] && DIR="."
readonly DIR

command -v jq >/dev/null || { echo >&2 "error: jq not found"; exit 3; }

function usage() {
    cat <<END >&2
USAGE: $0 [-o file] [-L] [-u] [-f tfvars.json] [-v|-h]
        -o file        # where to write the feed (default db/dist/google-products.tsv)
        -L             # build from the seed SQL in a throwaway SQLite database instead of the real D1 (a preview; needs sqlite3)
        -u             # upload the feed to the images bucket, served at IMAGES_ORIGIN/${OBJECT_KEY}
        -f file        # credentials JSON (default tf/secrets.auto.tfvars.json)
        -h|?           # usage
        -v             # verbose: print the query

Writes the Google Merchant Center product feed: a tab-separated file with one row for each active product, in the
attributes of Google's product data specification. Merchant Center fetches it from the URL, once a day or as scheduled
in the data source (Products > Data sources > Add product source > Add a file > Enter a link to your file).
  - links and photos use ORIGIN and IMAGES_ORIGIN from the rendered apps/www/wrangler.jsonc (make -C apps config);
  - prices are the stored GST-inclusive AUD cents; shipping is free, as a tree is planted, not delivered;
  - descriptions lose their Markdown and line breaks; a product without a photo is left out, with a warning.

eg,
     $0 -L            # preview from the seed
     $0 -u            # from the real database, then upload
END
    exit "$1"
}

declare -r OBJECT_KEY='feeds/google-products.tsv'
declare -r BUCKET='plantmeatree-images'
# Merchant Center fetches it at most a few times a day; short, so a re-upload shows at once
declare -r FEED_CACHE='public, max-age=300'
declare -r BRAND='plantmeatree'
# 1684 = Home & Garden > Plants > Trees (https://www.google.com/basepages/producttype/taxonomy-with-ids.en-US.txt)
declare -r CATEGORY='1684'

declare root=''
root=$(cd "${DIR}/.." && pwd)
readonly root

declare file="${root}/tf/secrets.auto.tfvars.json"
declare out="${root}/db/dist/google-products.tsv"
declare opt_seed=0
declare opt_upload=0
declare opt_verbose=0

while getopts ":o:f:Luhv?" opt; do
    case ${opt} in
    o) out=${OPTARG} ;;
    f) file=${OPTARG} ;;
    L) opt_seed=1 ;;
    u) opt_upload=1 ;;
    v) opt_verbose=1 ;;
    h) usage 0 ;;
    \?) [[ "${OPTARG}" == "?" ]] && usage 0
        echo >&2 "ERROR: illegal option -- ${OPTARG}"
        usage 1 ;;
    :) echo >&2 "ERROR: option requires an argument -- ${OPTARG}"; usage 1 ;;
    esac
done

declare -r config="${root}/apps/www/wrangler.jsonc"
declare -r wrangler="${root}/apps/www/node_modules/.bin/wrangler"
[[ -f "${config}" ]] || { echo >&2 "ERROR: ${config} missing (make -C apps config)"; usage 1; }
[[ ${opt_seed} -eq 1 ]] && { command -v sqlite3 >/dev/null || { echo >&2 "error: sqlite3 not found"; exit 3; }; }
if [[ ${opt_seed} -eq 0 || ${opt_upload} -eq 1 ]]; then
    [[ -f "${file}" ]]     || { echo >&2 "ERROR: credentials file missing: ${file}"; usage 1; }
    [[ -x "${wrangler}" ]] || { echo >&2 "ERROR: wrangler not installed in apps/www (make install)"; usage 1; }
    # wrangler runs from apps/www, so the credentials file is named by its absolute path
    file="$(cd "$(dirname "${file}")" && pwd)/$(basename "${file}")"
fi
readonly file

declare origin images_origin
origin=$(jq -r '.vars.ORIGIN // empty' "${config}")
images_origin=$(jq -r '.vars.IMAGES_ORIGIN // empty' "${config}")
readonly origin images_origin
[[ "${origin}" == https://* ]]        || { echo >&2 "ERROR: vars.ORIGIN in ${config} isn't an https URL"; exit 1; }
[[ "${images_origin}" == https://* ]] || { echo >&2 "ERROR: vars.IMAGES_ORIGIN in ${config} isn't an https URL"; exit 1; }

declare -r QUERY="SELECT id, slug, name, botanical_name, short_description, description_md, price_cents, currency, image_key
FROM products WHERE active = 1 ORDER BY sort, name"
[[ ${opt_verbose} -eq 1 ]] && echo >&2 "${QUERY}"

# ---------------------------------------------------------------- the products
declare rows=''
if [[ ${opt_seed} -eq 1 ]]; then
    declare db=''
    db=$(mktemp -u "${TMPDIR:-/tmp}/pmt-feed.XXXXXX")
    readonly db
    # the same order as make -C db check: every migration, then every seed file
    for f in "${root}"/db/migrations/*.sql "${root}"/db/seed/*.sql; do
        sqlite3 -bail "${db}" ".read ${f}"
    done
    rows=$(sqlite3 -json "${db}" "${QUERY}")
    rm -f "${db}"
else
    rows=$(cd "${root}/apps/www" && "${root}/scripts/with-cf-env.sh" -f "${file}" -- "${wrangler}" d1 execute plantmeatree \
        --remote -c wrangler.jsonc --json --command "${QUERY}" | jq -c '.[0].results // []')
fi
[[ -n "${rows}" ]] || rows='[]'
readonly rows

jq -r '.[] | select((.image_key // "") == "") | "warning: \(.id) has no photo; left out (Google needs image_link)"' <<<"${rows}" >&2

# ---------------------------------------------------------------- the feed
mkdir -p "$(dirname "${out}")"
# One header row, then a row per product. No field may hold a tab or a line break, so every value is flattened.
jq -r --arg origin "${origin}" --arg img "${images_origin}" --arg brand "${BRAND}" --arg category "${CATEGORY}" '
    def flat: tostring | gsub("[\\t\\r\\n ]+"; " ") | ltrimstr(" ") | rtrimstr(" ");
    # Markdown to plain text: links keep their text, emphasis, code and heading marks go
    def plain: gsub("\\[(?<t>[^\\]]*)\\]\\([^)]*\\)"; .t) | gsub("^ *#+ *"; "") | gsub("[*`]|__"; "") | flat;
    def money: "\(. / 100 | floor).\(. % 100 | tostring | if length < 2 then "0" + . else . end)";
    ["id","title","description","link","image_link","availability","price","condition","brand","identifier_exists",
     "google_product_category","product_type","shipping"],
    ( .[] | select((.image_key // "") != "")
      | [ .id,
          ("\(.name) (\(.botanical_name)), native tree planted for you" | flat | .[0:150]),
          ("\(.short_description) \(.description_md | plain)" | flat | .[0:5000]),
          "\($origin)/trees/\(.slug)",
          "\($img)/\(.image_key)",
          "in_stock",
          "\(.price_cents | money) \(.currency)",
          "new",
          $brand,
          # trees have no GTIN or MPN
          "no",
          $category,
          "Trees > Australian natives",
          # country:region:service:price; nothing is posted
          "AU:::0.00 \(.currency)" ] )
    | map(flat) | join("\t")' <<<"${rows}" >"${out}"

declare -i count=0
count=$(($(wc -l <"${out}") - 1))
readonly count
[[ ${count} -gt 0 ]] || { echo >&2 "ERROR: no active product with a photo; ${out} has the header only"; exit 1; }
echo "wrote ${out}: ${count} products"

# ---------------------------------------------------------------- upload
if [[ ${opt_upload} -eq 1 ]]; then
    (cd "${root}/apps/www" && "${root}/scripts/with-cf-env.sh" -f "${file}" -- "${wrangler}" r2 object put "${BUCKET}/${OBJECT_KEY}" \
        --file="${out}" --content-type='text/tab-separated-values; charset=utf-8' --cache-control "${FEED_CACHE}" --remote >/dev/null)
    echo "uploaded: ${images_origin}/${OBJECT_KEY}"
fi
