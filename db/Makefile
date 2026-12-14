SHELL := /bin/bash
.DEFAULT_GOAL := help

.PHONY: help check migrate-local seed-local setup-local images images-upload-local
.PHONY: migrate-remote seed-remote images-upload-remote merchant-feed merchant-feed-upload

# wrangler runs inside apps/www (it reads that app's bindings), so files are passed by absolute path.
WRANGLER := pnpm --filter @plantmeatree/www exec wrangler
DEV_CONFIG := wrangler.dev.jsonc
# The real database needs the Cloudflare credentials and the rendered apps/www/wrangler.jsonc (make -C ../apps config)
CF := ../scripts/with-cf-env.sh --
PROD := $(CF) $(WRANGLER)
# Stored with each photo; the bucket's custom domain sends it as is. Keys aren't versioned, so not "immutable".
IMAGE_CACHE := public, max-age=604800

help: ## List targets
	@grep -E '^[a-zA-Z0-9_-]+:.*##' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-22s %s\n", $$1, $$2}'

check: ## Apply every migration and the seed to a throwaway SQLite database
	@db=$$(mktemp -u "$${TMPDIR:-/tmp}/pmt.XXXXXX.db"); \
	files=$$(ls migrations/*.sql seed/*.sql | sort -t/ -k1,1 -k2); \
	{ echo 'PRAGMA foreign_keys=ON;'; for f in $$files; do echo ".read $$f"; done; \
	  echo 'PRAGMA foreign_key_check;'; } | sqlite3 -bail "$$db" && \
	echo "db check ok: $$(sqlite3 "$$db" 'select count(*) from products') products"

# ---- Local (make -C ../apps dev uses this database) ---------------------------------------------------------

migrate-local: ## Apply migrations to the local dev database
	$(WRANGLER) d1 migrations apply plantmeatree --local -c $(DEV_CONFIG)

seed-local: ## Load the dummy catalogue into the local dev database (safe to re-run)
	@for f in $$(ls seed/*.sql | sort); do \
	  echo "seeding $$f"; $(WRANGLER) d1 execute plantmeatree --local -c $(DEV_CONFIG) --file=$(CURDIR)/$$f || exit 1; \
	done

images-upload-local: ## Put the tree photos into the local R2 bucket
	@for f in images/trees/*.jpg; do \
	  $(WRANGLER) r2 object put plantmeatree-images/trees/$$(basename $$f) --file=$(CURDIR)/$$f --content-type=image/jpeg --local -c $(DEV_CONFIG) >/dev/null || exit 1; \
	done; echo "uploaded $$(ls images/trees/*.jpg | wc -l | tr -d ' ') photos"

setup-local: migrate-local seed-local images-upload-local ## Migrate, seed and upload photos locally

# ---- Real database (Cloudflare D1 / R2) -----------------------------------------------------------------------

migrate-remote: ## Apply D1 migrations to the real database
	$(PROD) d1 migrations apply plantmeatree --remote -c wrangler.jsonc

seed-remote: ## Load the dummy catalogue into the real database (safe to re-run)
	@for f in $$(ls seed/*.sql | sort); do \
	  echo "seeding $$f"; $(PROD) d1 execute plantmeatree --remote -c wrangler.jsonc --file=$(CURDIR)/$$f || exit 1; \
	done

images-upload-remote: ## Put the tree photos into the real R2 bucket
	@for f in images/trees/*.jpg; do \
	  $(PROD) r2 object put plantmeatree-images/trees/$$(basename $$f) --file=$(CURDIR)/$$f --content-type=image/jpeg --cache-control "$(IMAGE_CACHE)" --remote >/dev/null || exit 1; \
	done; echo "uploaded $$(ls images/trees/*.jpg | wc -l | tr -d ' ') photos"

# ---- Photos -----------------------------------------------------------------------------------------------------

images: ## Re-download the tree photos from Wikimedia Commons (checks licences, rewrites credits)
	../scripts/fetch-images.sh

# ---- Google Merchant Center -------------------------------------------------------------------------------------

merchant-feed: ## Write the Google Merchant Center product feed (dist/google-products.tsv) from the real database
	../scripts/merchant-feed.sh

merchant-feed-upload: ## Write the product feed and put it at https://img.plantmeatree.net/feeds/google-products.tsv
	../scripts/merchant-feed.sh -u
