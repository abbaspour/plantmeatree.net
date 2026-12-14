import { type AgentResolver, agentCache, createAgentResolver, customFetch } from "@abbaspour/poppy-rs";
import { kvAgentCache } from "@abbaspour/poppy-rs/cloudflare";
import type { Deps } from "../deps.js";
import type { Env } from "../env.js";

let resolvers = new WeakMap<Deps, AgentResolver>();

/**
 * The Personal Agents' client metadata and keys (§4.1), fetched and cached by `@abbaspour/poppy-rs`. One resolver per app, so
 * its memory cache lasts as long as the isolate; where a KV namespace is bound, copies are shared by every instance of the
 * Worker, and an outage at an agent's server falls back on the last good copy for up to a day.
 *
 * It fetches through `deps.fetch` when it is set, read at each fetch, so tests can swap the network.
 */
export function agentsFor(env: Env, deps: Deps): AgentResolver {
  let agents = resolvers.get(deps);
  if (!agents) {
    agents = createAgentResolver({
      allowInsecure: env.DEV_ALLOW_HTTP === "true",
      [customFetch]: (url, options) => (deps.fetch ?? fetch)(url, options),
      ...(env.CACHE && { [agentCache]: kvAgentCache(env.CACHE) }),
    });
    resolvers.set(deps, agents);
  }
  return agents;
}

/** Forgets every resolver's memory cache, as a new isolate would. For tests. */
export function resetAgents(): void {
  resolvers = new WeakMap();
}
