SHELL := /bin/bash
.DEFAULT_GOAL := plan

.PHONY: help plan apply init fmt validate output test creds-check auth0-ea auth0-verify logpush-fields logpush-status logs-check

# Credentials live in secrets.auto.tfvars.json (gitignored, you create it: see ../README.md and the .example file
# next to this Makefile). Terraform reads it by itself; the helper scripts read the same file. State is local
# (terraform.tfstate, gitignored) and holds secrets.
secrets.auto.tfvars.json:
	@echo "tf/secrets.auto.tfvars.json is missing. Copy secrets.auto.tfvars.json.example to it and fill it in (see ../README.md)." >&2
	@exit 1

# Providers are downloaded once; run `make init` again after changing providers.tf.
.terraform/.initialized: providers.tf
	terraform init -input=false
	@touch $@

help: ## List targets
	@grep -E '^[a-zA-Z0-9_-]+:.*##' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-14s %s\n", $$1, $$2}'

plan: .terraform/.initialized secrets.auto.tfvars.json ## Show what would change (default)
	terraform plan -input=false

apply: .terraform/.initialized secrets.auto.tfvars.json ## Apply the changes to Auth0, Cloudflare and Stripe (test mode) WITHOUT asking
	terraform apply -input=false -auto-approve

init: ## terraform init (re-run after changing provider versions)
	terraform init -input=false
	@touch .terraform/.initialized

fmt: ## Format the Terraform files
	terraform fmt -recursive

validate: ## Check formatting and validity, without touching any account
	@terraform init -backend=false -input=false >/dev/null
	terraform fmt -recursive -check
	terraform validate

output: ## Show non-secret outputs (ids, hosts, audiences)
	terraform output

test: ## Unit-test the Auth0 Actions (plain node, no install needed)
	node --test 'actions/*.test.js'

creds-check: secrets.auto.tfvars.json ## One read-only call each to Auth0, Cloudflare, Stripe, Resend and New Relic with those credentials
	../scripts/check-credentials.sh -f secrets.auto.tfvars.json

auth0-ea: secrets.auto.tfvars.json ## Re-apply the early-access Auth0 settings the provider lacks (reports what is still pending)
	../scripts/auth0-ea-patch.sh -f secrets.auto.tfvars.json \
	  -c $$(terraform output -raw web_client_id) -d www.plantmeatree.net \
	  -r $$(terraform output -raw store_audience) -r $$(terraform output -raw mcp_audience)

auth0-verify: ## Print the issuer and a few capabilities Auth0 advertises on the custom domain
	curl -s https://auth.plantmeatree.net/.well-known/openid-configuration | jq '{issuer, jwks_uri, cimd: .client_id_metadata_document_supported, scopes_supported}'

logpush-fields: secrets.auto.tfvars.json ## List the http_requests fields this zone's plan offers (V=1 adds descriptions)
	../scripts/logpush.sh -f secrets.auto.tfvars.json -z $$(terraform output -raw zone_id) -F $(if $(V),-v)

logpush-status: secrets.auto.tfvars.json ## Show whether the Logpush job is enabled, its last delivery and last error
	../scripts/logpush.sh -f secrets.auto.tfvars.json -z $$(terraform output -raw zone_id) -S

logs-check: secrets.auto.tfvars.json ## Send one request with test headers and wait for it in New Relic (the site must be reachable)
	../scripts/logs-check.sh -f secrets.auto.tfvars.json

