# Spikes

Each spike answers one risky assumption from `PLAN.md`. Write the result under the heading, with the date and the tenant it was tried on. These need the live Auth0 tenant, so they can't run in CI.

## S1: Poppy browser join into an SPA client

Question: can `allow_personal_agent_browser_join` be set on an SPA client, and does the join end in a login to the SPA?
Fallback if not: a server-side `/login` on the Worker handles only the join.

Result (2026-12-03, tenant `plantmeatree.au.auth0.com`): **partly answered.**
- The tenant accepts `allow_personal_agent_browser_join: true` on an **SPA** client (the Management API PATCH returned 200 and the value reads back). The Auth0 docs only describe it for "first-party applications", and name no app type, so the SPA path is not ruled out.
- Still untested: an actual join ending in a login to the SPA. That needs the deployed site, the web app's `/login` route, and a Poppy agent. Fallback unchanged.
- Agents are visible to post-login Actions as `event.agent.agent_id` (docs: "Add the refresh token Action"). `agent_subject_claims: auth0-v1` was refused on this tenant until 2026-12-04 ("account is not allowed to perform this operation"); it is now applied, so `act` should be in the access token (not yet seen in a real one).

## S2: Anonymous session from the SPA through `auth.` to login

Question: does `POST https://auth.plantmeatree.net/anonymous/token` with `credentials: 'include'` set the `auth0_anon` cookie on the sibling domain, and does the next `/authorize` carry it so `event.anonymous_session` shows up in the post-login Action?
Fallback if not: the `anon_transfer_token` ticket.

Result: _not run_

## S3: Mixed public and protected MCP tools

Question: do ChatGPT developer mode and Claude Desktop both start linking when a protected tool returns the auth challenge mid-session, while public tools work with no token?
Fallback if not: two endpoints, `/mcp` (public) and `/mcp/account` (auth required).

Result (2026-12-03): **server side done and tried in ChatGPT.** `/mcp` answers account tools called without a token as an HTTP 401 challenge and also returns `_meta["mcp/www_authenticate"]` in tool results; public tools work with no token; tested with the SDK's own client and the ext-apps reference host. **Tried in ChatGPT by Amin on 2026-12-03: it worked** (browsing, cart, checkout through the screens). Not yet tried in Claude Desktop: whether it starts sign-in from the 401 in the middle of a chat, and whether it registers against this tenant. Fallback unchanged: two endpoints, `/mcp` (public) and `/mcp/account` (sign-in required).

## S4: Auth0 Terraform provider coverage

Question: which early-access fields does the provider support (`anonymous_sessions`, `allow_personal_agent_browser_join`, `agent_subject_claims`, `subject_type_authorization`, CIMD, `protected_resources`)?
Anything it lacks goes through `scripts/auth0-ea-patch.sh`.

Result: _not run_

## S5: Account linking

Question: after the `link-by-verified-email` Action calls `setPrimaryUser`, do the tokens of the same login (SPA, refresh, Poppy join) carry the older user's `sub`? What do Google and Facebook return for `email` and `email_verified`?

Result: _not run_
