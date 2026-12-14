> **Status: an experiment, not deployed.** Nothing in the main build, Terraform root (`tf/`) or Makefiles uses these files.
> They keep the layout they had in the repo (`tf/` and `scripts/` side by side), so the relative paths inside them still
> resolve here. To bring the transformer back: copy `tf/*` into the root `tf/`, the scripts into `scripts/`, restore the
> `agent-ips` and `transformer-*` targets in `tf/Makefile`, and drop the job's `filter` (a Logpush job has a filter or a
> transformer, not both; the transformer's SQL carries the zone test).

# Detecting personal agents from the edge request log

Researched 2026-12-07 for Phase 7.6 (`PLAN.md`). The labelling runs inside Logpush as a **Transformer** (SQL on each batch,
`tf/cloudflare-logpush-transformer.tf`), so New Relic receives `AgentName`, `AgentConfidence` and `AgentEvidence` next to the
fields it already got. The dashboard's "Requests by agent" chart counts `AgentName`.

**A label means "these signals point at X", never "verified as X".** The transformer can't check an Ed25519 signature, and this zone
is on the Cloudflare Free plan (no bot score, no JA3 or JA4, no Cloudflare bot-detection tags).

Legend: **[V]** the vendor's own page or source code, **[CF]** Cloudflare Radar or its signer registry, **[3P]** a third party,
**[I]** inference. Vendors change these quickly; every row names where it was read.

## What the labels mean

`AgentConfidence`, strongest first:

| Value | Meaning |
|---|---|
| `cf-verified` | A vendor signal matched and Cloudflare's own `VerifiedBotCategory` is filled. Whether Cloudflare fills it on a Free zone is **not confirmed**; check with `SELECT count(*) FROM Log FACET VerifiedBotCategory` |
| `ip-verified` | A UA or signature claim, and the address is in the vendor's published list |
| `signed-claim` | The `Signature-Agent` header names the vendor's host. The signature itself is **not** checked |
| `ua-claim` | The User-Agent token or a vendor header matched |
| `fingerprint` | Header shape only (OpenClaw's defaults, Poppy discovery, headless or mismatched browser) |

`AgentName` is one of the seven agents, or `Other signed agent` (any other `Signature-Agent`), `Other AI agent` (known AI fetchers
and crawlers, and Anthropic's API egress range), `Poppy agent (unattributed)` or `Unattributed automation`. It is absent on
everything else, so the chart shows agents only. `AgentEvidence` lists the signals that fired (`signature-agent`, `ua`, `ip-list`,
`poppy`, `discovery-path`, `cf-verified`, `headless`, `ch-mismatch`, `no-client-hints`, `markdown-accept`).

The first rule that matches wins: vendor signature hosts, then vendor UA tokens, then OpenClaw's fingerprint, then the generic buckets.

## Factors beyond the original list

| Factor | Why it matters | State |
|---|---|---|
| `VerifiedBotCategory` | Cloudflare verifies Web Bot Auth signatures itself. If it is filled on a Free zone it is a *verified* signal | Logged; used for `cf-verified` |
| `ClientIPClass` | Cloudflare's IP class (`searchEngine`, `tor`, `badHost`, ...). Keeps verified search crawlers out of the "automation" bucket | Logged; used |
| `ClientRequestProtocol` | Chrome uses HTTP/2 or 3. Node, Python and Go fetchers often use HTTP/1.1 | Logged; **not used yet** |
| `ClientSSLProtocol`, `ClientSSLCipher`, `ClientTLSKeyExchangeGroup` | A stand-in for JA3/JA4: a UA claiming current Chrome should negotiate TLS 1.3 with a post-quantum key exchange | Logged; **not used yet** |
| Discovery paths | Agents fetch `/.well-known/poppy.json`, `/.well-known/ucp`, `/mcp`, `/llms.txt`. A Poppy-aware agent's *browser* sends no Poppy header (it joins through `browser_session_endpoint`), so the discovery fetch is the tell | Logged; `poppy.json` and `/poppy/` used |
| `Accept` shape | OpenClaw's `web_fetch` sends `text/markdown, text/html;q=0.9, */*;q=0.1` | Used |
| `Accept-Encoding`, `Sec-Fetch-*`, `Poppy-Extensions`, `X-Agent`, `From`, `Via`, `Forwarded`, `Priority`, `Upgrade-Insecure-Requests` | Header-shape and proxy-chain signals | **Newly logged** (Phase 7.6) |
| Client-hint vs. User-Agent mismatch | A Mac UA with `Sec-CH-UA-Platform: "Linux"` is a known ChatGPT cloud-browser tell; `HeadlessChrome` in the UA or the brands | Used (needs a hosting ASN too) |
| Request cadence, page-to-page jumps, no static-asset fetches | Strong in practice, but needs several requests | Not a transformer job; NRQL later |
| Token claims (`client_id`, `act`, Poppy session `iss`) | The Worker already verifies these (`classifyRequest`, `apps/www/src/auth.ts`). The only *verified* identity we have | Not in Logpush. A Worker event joined on `RayID` is the follow-up |
| Reverse DNS, header order and case, HTTP/2 settings, TCP fingerprint | Classic bot signals | Not available on Free |
| `Referer: chatgpt.com`, `utm_source=chatgpt.com` | A *human* clicking through from an assistant. Not an agent | Logged; deliberately not counted |

## Detection by agent

| Agent | What it is | User-Agent | IP / ASN | Web Bot Auth | Poppy | Rule used (confidence) |
|---|---|---|---|---|---|---|
| **Meta Muse** | Personal agent, US launch 2026-09-08. A cloud Linux VM with a browser, plus a Chrome extension that drives the user's own Chrome [V: muse.ai, meta.com help] | None published [V]. Chromium on Linux; a `muse-` pattern is reported [3P, unverified]. The closest documented Meta token is `meta-externalfetcher/1.1` [V: developers.facebook.com/docs/sharing/webmasters/web-crawlers] | Not published [V]. About 81% from Cloudflare AS13335 and 18% Fastly AS54113, **not** Meta's AS32934 [3P: DataDome, unverified] | **Partly signed.** `Signature-Agent: https://muse.ai` is inferred, not read from a request. Key directory `muse.ai/.well-known/http-message-signatures-directory`, 2 Ed25519 keys [CF: radar.cloudflare.com/bots/directory/muse] | **Yes, the only live implementer** [V: sierra.ai/blog/releasing-poppy]. `client_id` `https://muse.ai/poppy/agent.json`. `Poppy-Session` and `Poppy-Version` go on API calls and non-browser fetches; a browser joins the session instead | `Signature-Agent` host `muse.ai` → `signed-claim`. UA `muse-` or `X-Agent: muse` → `ua-claim`. Poppy headers add `poppy` to the evidence. The extension can't be detected |
| **OpenAI Dots** | Always-on agents in ChatGPT, launched 2026-09-29, to Plus worldwide 2026-12-02. A cloud browser, or the user's own connected computer [V: openai.com/index/introducing-dots] | None documented [V]. Plain desktop Chrome. A 2025 capture of the ChatGPT agent showed a Mac UA with `Sec-CH-UA-Platform: "Linux"` [3P: simonwillison.net/2025/Aug/4] | Not published for the cloud browser [V]. `openai.com/chatgpt-user.json` covers only the `ChatGPT-User` fetcher. Probably AS13335 [I] | **Yes, mostly.** `Signature-Agent: "https://chatgpt.com"` (quoted). Cloudflare verifies it: bot tag `chatgpt-agent`, detection ID 129220581, listed as "dots, OpenAI" under Personal Agents [V: developers.openai.com/commerce/agent-access] | OpenAI is a design partner; no client published [V] | `Signature-Agent` host `chatgpt.com` → `signed-claim`, or `cf-verified`. Unsigned traffic is not attributable |
| **Gemini Spark** (renamed "Tasks") | Google's 24/7 agent, launched 2026-05-19. A remote cloud browser, or Chrome auto-browse in the user's own desktop Chrome [V: blog.google, support.google.com/gemini/answer/17094507] | **`Google-Agent`** inside the KHTML parentheses: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko; compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent) Chrome/W.X.Y.Z Safari/537.36` [V: developers.google.com/crawling/docs/crawlers-fetchers/google-user-triggered-fetchers]. Google doesn't say Spark uses it [I] | **Published** [V]: `developers.google.com/static/crawling/ipranges/user-triggered-agents.json`. 12 IPv4 prefixes (for example `136.122.0.0/16`) and 8 IPv6 `/124`s under `2001:4860:c::`. AS15169 [I] | **Experimental, some requests only** [V: developers.google.com/crawling/docs/crawlers-fetchers/allow-google-agent]. `Signature-Agent: g="https://agent.bot.goog"` (dictionary form, which Cloudflare's own verifier rejects [3P]) | No evidence | UA `google-agent` + listed address → `ip-verified`. `agent.bot.goog` signer → `signed-claim`. UA alone → `ua-claim`. Chrome auto-browse can't be detected |
| **Anthropic Duet** | Proactive agent, research preview launched 2026-10-21. Connectors, or a cloud VM with its own browser [V: claude.com/resources/articles/claude-duet] | **`Claude-Agent`** [V: support.claude.com/en/articles/18234133]: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko;compatible; Claude-Agent/1.0) Chrome/154.0.0.0 Safari/537.36`. Match the token only; Anthropic says the rest can change | **Published** [V], as a SAIL TOML file: `claude.com/.well-known/sail` (`expires_after` 3600 s). 10 IPv4 addresses, mostly Google Cloud (AS396982) [I]. Connector and MCP calls come from API egress `160.79.104.0/21` and `153.61.208.0/20` [V: platform.claude.com/docs/en/api/ip-addresses] | **No** [V] | No [3P] | UA `claude-agent` + listed address → `ip-verified`. UA alone → `ua-claim`. API egress alone → `Other AI agent` (it could be any Claude connector) |
| **Grok Bot** (xAI) | "Always-on" agent team on hosted cloud computers running on Cursor's cloud; beta since about 2026-08 [V: docs.grok.com/grok-bot/security] | None documented [V]. Cloudflare Radar lists the pattern `GrokAgent` [CF]. A real headful browser [3P] | **Not published.** Shared static egress IPs on request from xAI; traffic can also be routed through the user's own computer [V] | **Used to sign** (key directory `cursorusercontent.com/.well-known/http-message-signatures-directory` [CF]); signing reportedly **stopped around 2026-10-09** [3P: fingerprint.com blog] | No | UA `grokagent` → `ua-claim`. Signer `cursorusercontent.com` → `signed-claim`. Otherwise not detectable |
| **Instinct** | Personal agent you text or call, from Spear Street Technology (invite only). A cloud computer and browser per user, optionally a paired Mac [V: instinct.com] | **None.** Ordinary Chrome on Linux [3P: airglow.so, verisoul.ai] | Not published. Cloud ASNs, or the user's home IP [I] | No [3P] | Named a launch partner, but no client published; it "can't support it natively" [3P: Lorikeet, Oct 2026] | **No positive rule.** It has an empty entry in `agents.json`, so adding a signal later is a one-line change |
| **OpenClaw** | Open-source personal agent you host yourself [V: github.com/openclaw/openclaw] | `web_fetch` default [V: `src/agents/tools/web-fetch.ts`]: `Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7_2) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36` with `Accept: text/markdown, text/html;q=0.9, */*;q=0.1`. Its managed browser is headless by default, so the UA says `HeadlessChrome/…` [V: docs.openclaw.ai/tools/browser/configuration]. Both can be overridden | None: the user's own home or VPS address. May fall back to Firecrawl [V] | No | No [3P] | That UA + a markdown-first `Accept` + no `Sec-CH-UA` → `fingerprint`. `HeadlessChrome` alone → `Unattributed automation` (Puppeteer sends it too) |

Signers in Cloudflare's registry that are named only as "Other signed agent": Manus (`https://api.manus.im`), Browserbase
(`https://www.browserbase.com`), Cloudflare Browser Run, Kernel (`https://www.kernel.sh`) and DuckAssistBot
(`https://assistbot.duckduckgo.com`) [CF: assets.radar.cloudflare.com/bots/signature-agent-registry.txt].

## What can and can't be seen

- **Tied to a vendor's network from logs:** Duet and Gemini Spark (UA token plus a published list).
- **Rests on a claim:** Dots and Muse (the `Signature-Agent` header, unchecked), unless `VerifiedBotCategory` upgrades it.
- **Rests on a default:** OpenClaw. A user can change its User-Agent.
- **Mostly invisible:** Grok Bot (stopped signing, no IP list) and Instinct (nothing published).
- **Never visible:** any mode that drives the user's own browser (Muse's extension, Spark's Chrome auto-browse, Claude in Chrome, Dots on the
  user's computer). Those requests are the user's.
- **Known false positive:** Cloudflare WARP users egress from AS13335. That is why the platform-mismatch rule needs both a mismatch and a
  hosting ASN. The "Chrome with no client hints" rule can still catch an unusual real browser.

## Keeping it current

- **Vendor lists:** `make -C tf agent-ips` re-downloads Google's JSON and Anthropic's SAIL file into `tf/agents/ip-ranges.json` (IPv4 as
  integer ranges, since the transformer SQL has no CIDR function). Then `make -C tf apply` pushes the new SQL. The file is public data and is
  committed. Anthropic asks for hourly refreshes; this is manual, which is enough for an experiment.
- **IPv6:** a range with at most 8 host bits is expanded to its exact addresses (Google's `/124`s become 16 each). A text prefix would be
  wrong for them. Larger ranges are dropped with a warning and left to the ASN signal. None are dropped today.
- **Rules:** edit `tf/agents/agents.json`. Add a case to `tf/agents/fixtures.json` first, then `make -C tf transformer-test`.
- **A bad transformer drops logs.** If the SQL fails at run time, Cloudflare doesn't deliver the batch and retries; after a while the
  records are lost. `scripts/logpush-transformer.sh -A` therefore runs every fixture through Cloudflare's preview endpoint and changes
  nothing unless all pass. Every expression in the SQL is null-safe for the same reason.
- **Cost:** transformed input is billed past 1 GB a month ($0.04/GB), counted on the uncompressed record that goes in. With the headers a
  record is about 2 to 3 KB (Phase 7.5 estimated 5 to 9 GB a month at 100,000 requests a day), so roughly 300,000 to 600,000 requests a
  month are free, then about $0.04 for each further 1 GB. Every request is transformed, agent or not.

## Sources (read 2026-12-07)

Cloudflare Transformers docs and API (`developers.cloudflare.com/logs/logpush/transformers`, `/api/resources/logpush/subresources/transformers`),
Basin Pipelines SQL reference, Google's `user-triggered-agents.json`, Anthropic's `claude.com/.well-known/sail`, OpenAI's
`developers.openai.com/commerce/agent-access`, the Poppy spec (`personalagentprotocol.org/docs/1.0/spec`), and the pages named in the table.
