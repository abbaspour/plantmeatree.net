SHELL := /bin/bash
.DEFAULT_GOAL := help

# Task-focused Makefiles live next to what they work on:
#   tf/Makefile    Terraform: plan (default), apply, credentials, Auth0 checks
#   db/Makefile    D1 database, seed data, tree photos (local and real)
#   apps/Makefile  The Workers: config, dev, deploy, secrets, smoke
# Run one with `make -C tf plan` or `cd tf && make`. This one only ties them together.

.PHONY: help install lockfile-check lint-sh typecheck test check deploy diagrams

help: ## List targets, including each Makefile's own
	@echo "root:"; grep -E '^[a-zA-Z0-9_-]+:.*##' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-20s %s\n", $$1, $$2}'
	@for d in tf db apps; do echo; echo "$$d (make -C $$d <target>):"; $(MAKE) --no-print-directory -s -C $$d help; done

install: ## Install dependencies, then make sure the lockfile has no internal registry URLs
	pnpm install
	@$(MAKE) --no-print-directory lockfile-check

lockfile-check: ## Fail if pnpm-lock.yaml mentions a private registry (this repo is open source)
	@if [ -f package-lock.json ]; then \
	  echo "package-lock.json found: this repo uses pnpm. Delete it (an npm run created it)."; exit 1; \
	fi
	@if [ -f pnpm-lock.yaml ] && grep -qiE 'jfrog|artifactory' pnpm-lock.yaml; then \
	  echo "pnpm-lock.yaml contains a private registry URL. Regenerate it against registry.npmjs.org."; exit 1; \
	fi

lint-sh: ## shellcheck every script
	@files=$$(find scripts -name '*.sh' 2>/dev/null); \
	if [ -n "$$files" ]; then shellcheck $$files; else echo "no scripts yet"; fi

typecheck: ## Typecheck every workspace package
	pnpm -r --if-present typecheck

test: ## Run every test suite (Auth0 Actions, then every package)
	$(MAKE) --no-print-directory -C tf test
	pnpm -r --if-present test

check: lockfile-check lint-sh typecheck test ## The gate for every phase: lockfile, SQLite schema, shell lint, Terraform, types, tests
	$(MAKE) --no-print-directory -C db check
	$(MAKE) --no-print-directory -C tf validate

diagrams: docs/well-known.svg ## Render the Graphviz diagrams in docs/

docs/%.svg: docs/%.dot
	dot -Tsvg $< -o $@

deploy: ## Everything to put the site live: terraform apply (no prompt), Workers, secrets, database
	$(MAKE) --no-print-directory -C tf apply
	$(MAKE) --no-print-directory -C apps deploy
	$(MAKE) --no-print-directory -C apps secrets
	$(MAKE) --no-print-directory -C db migrate-remote seed-remote images-upload-remote
