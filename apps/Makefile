SHELL := /bin/bash
.DEFAULT_GOAL := help

.PHONY: help config dev dev-web build-web build-widgets deploy deploy-www deploy-auth-proxy secrets secrets-auth-proxy smoke validate-poppy tail typecheck test

# The website (web, a Vite app) and the two Workers: www (www.plantmeatree.net, which also serves the built website)
# and auth-proxy (auth.plantmeatree.net).
# wrangler.jsonc for each is rendered from the Terraform outputs by `make config` (gitignored).
WRANGLER := pnpm --filter @plantmeatree/www exec wrangler
CF := ../scripts/with-cf-env.sh --

help: ## List targets
	@grep -E '^[a-zA-Z0-9_-]+:.*##' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-20s %s\n", $$1, $$2}'

config: ## Write apps/*/wrangler.jsonc and apps/web/.env.local from the Terraform outputs (run after every terraform apply)
	../scripts/render-config.sh

dev: ## Run the API locally on http://localhost:8787 (run `make -C ../db setup-local` first)
	$(WRANGLER) dev -c wrangler.dev.jsonc

dev-web: ## Run the website on http://localhost:5173, talking to `make dev` (needs `make config` once for the sign-in settings)
	pnpm --filter @plantmeatree/web dev

build-widgets: ## Build the chat screens (MCP Apps) into apps/www/src/mcp/widget-html.generated.ts
	pnpm --filter @plantmeatree/widgets build

build-web: ## Build the website into apps/web/dist, which www serves
	pnpm --filter @plantmeatree/web build

deploy-auth-proxy: ## Deploy auth.plantmeatree.net (the Auth0 custom domain proxy)
	$(CF) pnpm --filter @plantmeatree/auth-proxy exec wrangler deploy

deploy-www: ## Deploy www.plantmeatree.net (the API now; the SPA joins in a later phase)
	$(CF) $(WRANGLER) deploy -c wrangler.jsonc

deploy: config build-web build-widgets deploy-auth-proxy deploy-www ## Render the configs, build the website and chat screens, deploy both Workers (secrets and the database are separate)

secrets: ## Push all Worker secrets (Stripe, Resend, signing keys, Auth0 proxy key). Deploy first
	../scripts/push-secrets.sh -v

secrets-auth-proxy: ## Push only the auth proxy's CNAME_API_KEY (from Terraform; none of your own keys)
	../scripts/push-secrets.sh -a auth-proxy -v

smoke: ## Check the deployed site and the Auth0 custom domain end to end
	../scripts/smoke.sh

validate-poppy: ## Run the Poppy kit's validator against the deployed site (first: ../scripts/validate-poppy.sh -i, then deploy)
	../scripts/validate-poppy.sh

# `make tail` filters, all optional: WORKER=auth-proxy (default www), STATUS=error, METHOD=POST, SEARCH=text (in console.log
# output), IP=self (your own address), HEADER=name:value
WORKER ?= www
TAIL_FILTERS = $(if $(STATUS),--status $(STATUS)) $(if $(METHOD),--method $(METHOD)) $(if $(SEARCH),--search '$(SEARCH)') \
	$(if $(IP),--ip $(IP)) $(if $(HEADER),--header '$(HEADER)')

log: tail

tail: ## Stream a deployed Worker's logs to the console as plain text (WORKER=auth-proxy, STATUS=error, METHOD=, SEARCH=, IP=self, HEADER=)
ifeq ($(WORKER),www)
	$(CF) $(WRANGLER) tail -c wrangler.jsonc --format pretty $(TAIL_FILTERS)
else ifeq ($(WORKER),auth-proxy)
	$(CF) pnpm --filter @plantmeatree/auth-proxy exec wrangler tail --format pretty $(TAIL_FILTERS)
else
	$(error WORKER must be www or auth-proxy, not '$(WORKER)')
endif

typecheck: ## Typecheck both Workers
	pnpm --filter "./apps/*" --if-present typecheck

test: ## Run the Workers' tests
	pnpm --filter "./apps/*" --if-present test
