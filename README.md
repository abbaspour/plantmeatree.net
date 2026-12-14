# plantmeatree.net

An open-source tree-planting store. Pick a tree, a quantity and an optional gift note, pay on Stripe (test mode), and get an invoice and a confirmation email. People and AI agents use the same store: a responsive website, MCP Apps for ChatGPT and Claude, UCP for Gemini, and Poppy for personal agents. Every interaction is recorded with the channel and agent it came from, and shown under My Account.

It runs on Cloudflare Workers (D1, R2, KV) with Auth0 for sign-in, Resend for email and Terraform for all infrastructure.

**Status:** the database, the store API, the Auth0 and Cloudflare infrastructure, the auth proxy, the website, the MCP server (ChatGPT and Claude), the UCP endpoint (Gemini) and Poppy (personal agents such as Muse) are built. [`PLAN.md`](PLAN.md) has the design and a "Build status" section with what is done and what is next.

## What you need

### Accounts and tools

| What | Why |
|---|---|
| An **Auth0 tenant** with the early-access features below | Sign-in, APIs, the custom domain `auth.<your domain>` |
| A **Cloudflare account** with your domain already added as a zone | D1, R2, KV, Workers, DNS. Terraform uses your account email and **global API key** |
| A **Stripe** account | Test mode only. The code and Terraform refuse any other key |
| A **Resend** account with your domain verified | Order emails and Auth0's sign-in codes. A send-only API key is enough |
| A **New Relic** account (the free tier is enough) | Where the edge request log goes (Cloudflare Logpush) and where its dashboard lives. Terraform needs a **User** API key, `NRAK-...`. |
| Optional: Google and Facebook OAuth apps | Social sign-in. Skipped when their credentials are empty |
| `terraform` 1.9 or newer, `node` 22, `pnpm`, `jq`, `curl`, `sqlite3`, `openssl`, `shellcheck` | Everything else |

Add the Resend domain by hand in the Resend dashboard and publish the DNS records it shows, in Cloudflare. Terraform does not create them.

Incoming mail is optional. Cloudflare Email Routing (free) forwards every address at your domain to one mailbox (`tf/cloudflare-email.tf`). Add that mailbox once as a destination address in the Cloudflare dashboard (Email → Email Routing → Destination addresses) and click the link Cloudflare emails you. Then set `email_forward_to`.

### Auth0 tenant features

Terraform assumes the tenant has all of these enabled, and fails with a `403` on the first one that is missing, except Agent as Principal (see its row). There are no switches to turn any of them off. A self-managed custom domain (`auth.<your domain>`) is available on every plan, so it isn't listed.

| Feature | Used for |
|---|---|
| [**Anonymous sessions**](https://auth0.com/docs/manage-users/sessions/anonymous-sessions) (early access) | Guests get a token, so their cart and history follow them into an account |
| [**On-Behalf-Of token exchange**](https://auth0.com/docs/secure/call-apis-on-users-behalf/on-behalf-of-token-exchange) | The MCP server is a shim over the Store API: its Custom API client exchanges a person's MCP token for a Store API token |
| [**Passwordless on database connections**](https://auth0.com/docs/authenticate/database-connections/passwordless-authentication-for-db-connect) (email OTP for sign-up and sign-in) | Customers sign in with an emailed code; there are no passwords |
| [**Universal Commerce Protocol resource server**](https://auth0.com/docs/ai-agents-mcp/auth-for-ucp/configure-ucp-resource-server) (early access) | The Store API is the tenant's one UCP server and holds the `dev.ucp.*` scopes |
| [**Client ID Metadata Documents**](https://auth0.com/docs/get-started/auth0-overview/create-applications/register-applications-with-cimd), including dynamic registration from a `client_id` URL | Agents register by URL |
| [**Personal Agent Protocol (Poppy)**](https://auth0.com/docs/ai-agents-mcp/personal-agents) (beta) | Company domain, agent browser join, "available to personal agents" on the APIs |
| [**Agent as Principal**](https://auth0.com/docs/ai-agents-mcp/agent-as-principal) (early access) | `agent_subject_claims = auth0-v1` on the Store and MCP APIs puts the agent in the access token's `act` claim, so the API can tell an agent's browser from a person. The one feature Terraform can't set itself: `make -C tf auth0-ea` applies it, and reports PENDING if the tenant doesn't allow it yet. The rest still applies |
| [**Actions**](https://auth0.com/docs/customize/actions/actions-overview) on Node 22 | The post-login Actions in `tf/actions/` |
| [**My Account API**](https://auth0.com/docs/manage-users/my-account-api), activated (Dashboard → APIs → *Activate*) | The website's Security tab (passkeys and other sign-in methods). Without it that one tab says it isn't available; nothing else depends on it |

Terraform also needs a **machine-to-machine application** that is allowed to use the Auth0 Management API. Grant it all Management API scopes: it creates APIs, clients, connections, Actions, a custom domain and tenant settings. Its client id and secret go in the credentials file below.

## Credentials: `tf/secrets.auto.tfvars.json`

You create this file yourself. It is gitignored, Terraform loads it automatically, and the helper scripts read the same file.

```sh
cp tf/secrets.auto.tfvars.json.example tf/secrets.auto.tfvars.json
$EDITOR tf/secrets.auto.tfvars.json
make -C tf creds-check        # one read-only call to each service; prints ok or FAIL, never a value
```

| Key | Value |
|---|---|
| `auth0_domain` | The tenant's own domain, for example `your-tenant.au.auth0.com`, not the custom domain |
| `auth0_client_id`, `auth0_client_secret` | The machine-to-machine application above |
| `cloudflare_email`, `cloudflare_api_key` | Your Cloudflare login email and global API key |
| `cloudflare_account_id` | The account that holds the zone |
| `stripe_secret_key` | `sk_test_...` or `rk_test_...` |
| `resend_api_key` | `re_...` |
| `newrelic_account_id`, `newrelic_api_key`, `newrelic_region` | The New Relic account, a **User** API key (`NRAK-...`) and `US` or `EU`. Terraform makes the ingest key itself |
| `google_client_id`, `google_client_secret`, `facebook_client_id`, `facebook_client_secret` | Optional. Leave `""` to skip that provider |
| `google_ucp_client_id` | Optional. The OAuth client ID from the separate UCP GCP project ([`ucp-tenant-setup.md`](ucp-tenant-setup.md), 3b). The Google connection accepts it as an ID-token audience for Streamlined Linking. Only the ID: Auth0 never uses that client's secret |
| `google_ucp_project_id` | Optional. The project **ID** (not number) of that GCP project. Google's account-linking callbacks are built from it; when it's set, Terraform creates the Google (Gemini) application (`tf/auth0-gemini.tf`) |
| `email_forward_to` | Optional. The mailbox that gets all mail for `@<your domain>`; it must already be a verified Email Routing destination. Leave `""` for no incoming mail |

Other optional keys, with defaults: `log_credential_headers` (`true`: while testing, the raw `Authorization` and `Poppy-Session` headers go to New Relic; set it `false` before launch), `root_domain` (`plantmeatree.net`), `web_dev_origin` (`http://localhost:5173`), `resend_dns_records` (a list; leave empty if you added the records by hand) and `import_existing_google_connection` (the `con_...` id of a Google connection that already exists in the tenant).

The domain `plantmeatree.net` also appears in a few scripts and Makefile targets. Searching for it finds them if you fork this for another domain.

Never commit this file, `tf/terraform.tfstate` (it holds secrets) or the generated `apps/*/wrangler.jsonc`.

## Setting it up

```sh
pnpm install
make check                    # schema, shell lint, terraform validate, types and tests; needs no accounts

make -C tf                    # terraform plan (the default goal)
make -C tf apply              # applies WITHOUT asking: read the plan first

make -C apps deploy           # renders wrangler configs from the Terraform outputs, deploys both Workers
make -C apps secrets          # pushes the Worker secrets (Stripe, Resend, signing keys, the MCP server's Auth0 clients, the proxy key)
make -C db migrate-remote seed-remote images-upload-remote
make -C apps smoke            # checks the live site and the custom domain
```

Run the store on your own machine, with a local database and no accounts:

```sh
make -C db setup-local
make -C apps dev              # the API, http://localhost:8787
make -C apps config           # once: writes the website's sign-in settings (needs the Terraform outputs)
make -C apps dev-web          # the website, http://localhost:5173, talking to the API above
```

## Google Merchant Center product feed

`make -C db merchant-feed-upload` writes the catalogue as a tab-separated product feed and puts it in the photos bucket,
at `https://img.plantmeatree.net/feeds/google-products.tsv`. In Merchant Center, add it as a product source: *Products >
Data sources > Add product source > Add a file > Enter a link to your file*, then set the fetch schedule (daily). Run the
goal again after the catalogue changes; Merchant Center picks the new file up at its next fetch.

- Each active product becomes one row with these columns: `id`, `title`, `description` (Markdown removed), `link` (the tree's page), `image_link`, `price` (GST-inclusive AUD), `in_stock`, `new`, brand `plantmeatree`, `identifier_exists` `no` (trees have no GTIN), category `1684` (Home & Garden > Plants > Trees) and free shipping in AU.
- A product without a photo is left out, with a warning.
- `make -C db merchant-feed` only writes `db/dist/google-products.tsv`, which is gitignored. `scripts/merchant-feed.sh -L` previews the feed from the seed instead of the real database.

## Using it from ChatGPT or Claude

The Worker is an MCP server at `https://www.<your domain>/mcp`. In the assistant, add a **custom connector** with that address. Browsing the trees and filling a cart need no sign-in (the assistant keeps a `cart_token` for the guest); orders and history ask the person to sign in through Auth0 when first used. Payment is always on Stripe's own page.

The MCP server holds no store rules of its own: every tool is a call to the Store API, made as the same person. It accepts a token for itself or for the Store API. It exchanges one for itself for a Store API token with Auth0's [On-Behalf-Of token exchange](https://auth0.com/docs/secure/call-apis-on-users-behalf/on-behalf-of-token-exchange), asking for only the scopes it carries, and keeps the result until it expires. It passes a Store API token on as it is. A guest's `cart_token` is an Auth0 [anonymous session](https://auth0.com/docs/manage-users/sessions/anonymous-sessions) token for the Store API, started by the MCP server's guest client. After sign-in the server sends it with the person's token (`Guest-Token`), and the Store API moves that guest's cart and history into the account. The two clients are in `tf/auth0-clients.tf`; their secrets are Worker secrets (`make -C apps secrets`).

Try it without a chat app: `make -C apps dev`, then run the MCP Apps reference host from the [ext-apps repo](https://github.com/modelcontextprotocol/ext-apps) (`examples/basic-host`) with `SERVERS='["http://localhost:8787/mcp"]'`.

## Using it from a UCP platform (Gemini)

The Worker speaks the [Universal Commerce Protocol](https://ucp.dev) (version 2026-08-25, REST). Its profile is at `https://www.<your domain>/.well-known/ucp` and the API at `/ucp`. A platform names its own profile in `UCP-Agent`; we fetch it, check the version and capabilities, and, if the request is signed (RFC 9421, ES256), check the signature against the keys in it.

- **Without a signature** a platform can build a checkout and read it back. Paying is then left to the buyer: the checkout moves to `requires_escalation` and `continue_url` opens Stripe's payment page in their browser.
- **With a signature** it can also pay with a Stripe *test* PaymentMethod (`pm_card_visa`) through our handler `net.plantmeatree.www.stripe_test`, read the orders it made, and receive a signed order webhook at the `webhook_url` in its profile.
- **With the buyer's linked account** (Auth0, scope `dev.ucp.shopping.checkout:manage`) the order and history go on their account, and `dev.ucp.shopping.order:read` lets the platform read it with their token.

`make -C apps secrets` creates the signing key once (`UCP_SIGNING_KEY`, from `scripts/ucp-key.sh`). The notes the implementation follows are in [`docs/ucp-2026-08-25-notes.md`](docs/ucp-2026-08-25-notes.md).

## Using it from a personal agent (Poppy, Muse)

A Personal Agent finds the store from `https://www.<your domain>/.well-known/poppy.json`: the OpenAPI description (`/openapi.json`), the MCP server, the UCP profile, the sign-in scopes, a skill (`/skills/buy-a-tree/SKILL.md`) and where to send feedback. The agent sends a signed `Poppy-Session` header on every request. Signed out, the Session has its own cart (and can start a checkout, which the person pays on Stripe's page). Signed in, with an access token from Auth0, the Session is tied to the account: its cart and history move over and it can read orders and history.

- **The agent's own browser** joins through Auth0's `browser-session` endpoint, which ends at `/login` on the website; the banner at the top names the agent. It shares the Session's cart, and stops (with a notice) when the Session is ended.
- **Not in the Worker:** the sign-in (token endpoint, `private_key_jwt`) and the browser-join pages are Auth0's. `make -C tf auth0-ea` turns on the tenant side.
- **Check it:** `scripts/validate-poppy.sh -i` makes the validator's test agent and puts its two public files under `apps/web/public/poppy-test/`; deploy; then `make -C apps validate-poppy` runs the kit's validator against the live site.

## Troubleshooting a client: echo

Echo answers with JSON describing what the store makes of a request. It's for debugging Poppy, MCP and UCP clients, and it changes nothing: it writes no history, and it neither counts nor uses up a Poppy Session JWT. None of the three needs a scope or an account. It's registered where each kind of client looks for operations:

| Client | How to call it | Registered in |
|---|---|---|
| Poppy, or plain HTTP (`curl`) | `GET` or `POST https://www.<your domain>/api/echo` | `/openapi.json`, operations `echoRequest` and `echoRequestPost` (`security: [{}, {oauth2: []}]`). Personal Agents send their Session headers only to listed operations |
| MCP (ChatGPT, Claude) | The `echo` tool | The MCP tool list, with `noauth` and an `oauth2` scheme that has no scopes |
| UCP (Gemini) | `GET https://www.<your domain>/ucp/echo` | `/.well-known/ucp`, capability `net.plantmeatree.www.diagnostics.echo` (its spec and schema are under `/ucp/capabilities/echo`). The platform doesn't have to declare it |

The document:

- `access_token`: the Bearer token's header and claims, whether it verifies (and why not), and which API it's for (Store or MCP). It also says whether it's a user, guest or client-credentials token, plus its expiry against the server's clock.
- `poppy_session`: the decoded `Poppy-Session` JWT and its delegation, the verification result or error, and the Session's state in D1 (exists, ended, bound to an account).
- `mcp`: `Mcp-Session-Id`, `MCP-Protocol-Version`, `Accept`, and the JSON-RPC method and tool name (from the `echo` tool, or a JSON POST to `/api/echo`; never the arguments).
- `ucp`: the `UCP-Agent` profile URL, `Signature-Input`, `Signature-Agent`, and whether `Signature` and `Content-Digest` are present. Through `/ucp/echo`, also whether the signature **verified** and the negotiated version and capabilities.
- `user_agent` (with client hints), `network` and `time`. `network` holds the IP, its /24 or /64, and Cloudflare's colo, country, ASN, TLS and HTTP version. `request.ray_id` finds the request in New Relic.
- `classification`: the channel, agent, `signed_in` and `verified` the history log would record. On `/api/echo`, add `?path=/mcp` or `?path=/ucp/checkout-sessions` to classify it as a request to that route.

Where each one stops before it can explain:
- `/api/echo` explains a bad token or Session instead of refusing it, because it runs before the `/api` checks.
- The MCP tool and `/ucp/echo` sit behind their protocol's own checks. A bad token gets the usual 401, and on UCP so do a missing `UCP-Agent` or a bad signature.

The same document is written to the Worker's log, so `make -C apps tail` shows it pretty-printed (`IP=self` limits the stream to your own requests). Raw tokens and signatures are never echoed or logged, but the decoded claims (`sub`, email) are. `ECHO_ENABLED` switches it on. It's set in `scripts/render-config.sh`, which writes `apps/www/wrangler.jsonc`. Set it to `"false"` before launch; then the routes return 404, and the operation, tool and capability are no longer offered.

## Troubleshooting a refusal or a browser join

Echo explains a request a client sends on purpose. To find out why a real request was refused, there are three more tools:

- **`x-pmt-auth`** is on every `/api` and `/mcp` response. It sums up what the auth and Session checks decided, e.g. `token=none; session=header:verified` (an agent sent its Session header but no access token) or `token=ok; session=browser:active; joined=1` (an agent's joined browser). `token` is `none`, `ok`, `invalid`, `unsupported_scheme` (e.g. `DPoP`, which the API doesn't read) or `malformed`. `metadata=stale` means the agent's server was down and its keys came from a stored copy (below). Logpush keeps it, along with `www-authenticate` and `x-request-id` (`tf/cloudflare-logpush.tf`), so a New Relic record of a 401 says why.
- **The Worker logs one line** (`msg: "api"` or `"mcp"`) for each `/api` or `/mcp` request that is refused, that has a warning, or that is made in a Poppy Session (`make -C apps tail`, or Workers Logs). The line has the error and its description, the token's claims that aren't credentials (issuer, audience, client, subject kind, scopes, seconds to expiry, `act`), the Session key and the Session JWT's claims (`htm`, `htu`, clock skew, whether it covers a token with `ath`), the client match, the account binding, and the fetch mode. Warnings: `authorization_scheme_not_bearer`, `authorization_malformed`, `api_opened_as_page` (a browser opened an API URL as a page, so the website's sign-in, which lives in the page's script, isn't on it) and `agent_token_without_session_header`. An MCP line also has the JSON-RPC method, tool and client names (never the arguments) and `expected_aud`, the audiences `/mcp` accepts (its own and the Store API's), to compare with the token's `aud`. A tool's call to the Store API logs its own `api` line when refused, with the same `x-request-id`. MCP doesn't use Poppy Sessions, so a `Poppy-Session` header shows as `session=header:unchecked`. Tokens and signatures are never logged. Code: `apps/www/src/diag.ts`.
- **`scripts/join-trace.sh -a <agent metadata URL> -s 'YYYY-MM-DD HH:MM' -u ...`** puts one agent's window side by side: Auth0's log events and the scopes the person granted it, its Poppy Sessions and history in D1, and the edge log of the join, sign-in and API paths with the auth scheme, whether a `Poppy-Session` was sent, and `x-pmt-auth`, and the Worker's own log lines from Workers Logs (kept a few days), which have each refusal's reason in full. The join's own steps (`browser-session`, `authorize`) are only in the edge log; Auth0 logs only the login that ends the join.
- **The browser join in full.** With the Terraform variable `log_poppy_requests` on (TESTING ONLY; unset, it follows `log_credential_headers`), the `auth-proxy` Worker writes every `/poppy/*` request (Auth0's browser join) to its log as received, with every header and the body, and Auth0's response with its status, headers (each `Set-Cookie` and the `Location`) and body, both as `msg: "poppy-dump"` under the request's ray id. Headers are `[name, value]` pairs, because Workers Logs masks fields whose names look like credentials. These lines **contain live credentials**: the agent's access token and Poppy-Session JWT, the one-time code and the join cookie. Read them with `make -C apps tail WORKER=auth-proxy` or in Workers Logs, which keeps them a few days. The `cname-api-key` the proxy adds for Auth0 is never logged. Switching it: set the variable, `make -C tf apply`, then `make -C apps deploy`.

## Agents' client metadata

To verify a `Poppy-Session` header, the Worker needs the agent's client metadata document and key set (`packages/poppy/src/cimd.ts`). Copies are kept in each Worker instance's memory and in the `CACHE` KV namespace, which every instance shares (`apps/www/src/poppy/metadata-store.ts`), so one fetch serves them all.

- **Fresh** for the agent's `Cache-Control: max-age`, clamped to between 1 minute and 1 hour; 5 minutes when it sends none.
- **During an outage at the agent** (network error, timeout, 5xx, 429), the last good copy is used if it was fetched less than 24 hours ago. Never on a 404 or a response we refuse: that is what the agent publishes now. After 24 hours a key the agent removed stops being trusted, however long its server is down.
- **A key id the copy doesn't have** is refetched at most once a minute per agent, failed tries included, and is only ever trusted from a successful fetch.
- Only public documents are stored. A copy expires from KV 24 hours after it was fetched.

## Discovery endpoints (`.well-known`)

The apex, `plantmeatree.net`, serves nothing itself. Every path, `/.well-known/*` included, gets a 301 to `www.` (Cloudflare rule `apex_to_www` in `tf/cloudflare.tf`). The shop's documents live on `www.` and Auth0's on `auth.`.

![Who serves each .well-known document, and which are proxied](docs/well-known.svg)

| Host | Path | Protocol | What it is | Proxied or ours |
|---|---|---|---|---|
| `www.` | `/.well-known/ucp` | UCP | Business profile: services, capabilities, identity linking scopes, payment handlers, signing keys | **Ours**: `apps/www/src/ucp/profile.ts` |
| `www.` | `/.well-known/poppy.json` | Poppy | Discovery: OpenAPI, MCP, UCP extension, scopes, browser-session endpoint, tasks, skill | **Ours**: `apps/www/src/poppy/discovery.ts` |
| `www.` | `/.well-known/oauth-protected-resource` | OAuth (RFC 9728), for REST, UCP and Poppy | Store API resource document; `resource` is the exact audience | **Ours**: `apps/www/src/mcp/discovery.ts`, built with the MCP SDK |
| `www.` | `/.well-known/oauth-protected-resource/mcp` | OAuth (RFC 9728), for MCP | MCP server resource document | **Ours**: `apps/www/src/mcp/discovery.ts`, built with the MCP SDK |
| `www.` | `/.well-known/oauth-authorization-server` | OAuth (RFC 8414), stopgap for Google UCP | Auth0's metadata, passed through unchanged (status, body, headers) | **Proxy**: `authorizationServerPassThrough()` fetches it from `auth.` |
| `auth.` | `/.well-known/openid-configuration` | OIDC discovery | Auth0's OIDC metadata | **Proxy**: `apps/auth-proxy` forwards to Auth0 |
| `auth.` | `/.well-known/oauth-authorization-server` | OAuth (RFC 8414) | Auth0's authorization server metadata | **Proxy**: `apps/auth-proxy` |
| `auth.` | `/.well-known/jwks.json` | OIDC / JWT | Auth0's signing keys; the `www` Worker checks tokens against them | **Proxy**: `apps/auth-proxy` |

- **The `auth.` proxy is transparent.** `apps/auth-proxy` forwards every path to Auth0 and only changes headers: it drops client-supplied IP headers, then adds `cname-api-key` and `true-client-ip`. Whatever Auth0 serves, `auth.` serves.
- **The `www.` authorization-server document is a stopgap.** Google's UCP agents read it from the shop's domain, because the UCP profile doesn't name the authorization server. It goes through two proxies (`www` Worker, then `auth.`, then Auth0). Remove it once Google reads the `auth.` copy ([`ucp-tenant-setup.md`](ucp-tenant-setup.md), section 2). Only GET is passed through; other methods at that path, such as a CORS preflight, reach the MCP SDK's handler.
- The diagram's source is [`docs/well-known.dot`](docs/well-known.dot). After changing it, run `make diagrams`.

## Layout

| Path | What it holds |
|---|---|
| `tf/` | Terraform for Cloudflare, Auth0 and Stripe, plus the Auth0 Actions in `tf/actions/`. `make -C tf` |
| `db/` | D1 migrations, the dummy catalogue (six Sydney natives), the tree photos and their credits. `make -C db` |
| `apps/web` | The website: React, Vite, Tailwind, `@auth0/auth0-react`. Built into `apps/web/dist` and served by `www` |
| `apps/widgets` | The screens ChatGPT and Claude draw inside the chat (MCP Apps): a React page built into one HTML file |
| `apps/www` | The store Worker: API, MCP server at `/mcp`, UCP at `/ucp`, Stripe webhook, email outbox, cron, and the built website. `make -C apps` |
| `apps/auth-proxy` | The Worker behind `auth.<your domain>` that forwards to Auth0 |
| `packages/` | The shared domain core, the traffic classifier, shared types, and `poppy` (Session verification and the browser-join checks, with a fake Personal Agent for tests) |
| `scripts/` | Bash helpers used by the Makefiles |

`make help` lists every target in every Makefile.

## Licence

MIT, see [`LICENSE`](LICENSE). The tree photos are from Wikimedia Commons under their own licences; credits are in [`db/images/CREDITS.md`](db/images/CREDITS.md) and come back from the API with each tree, so the website can show them.
