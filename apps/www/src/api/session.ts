import { errorResponse, errors } from "@abbaspour/poppy-rs";
import { agentFromAct } from "@plantmeatree/poppy";
import { type Context, Hono } from "hono";
import type { AppEnv } from "../app-context.js";
import { json } from "../http.js";
import { agentsFor } from "../poppy/agents.js";
import { agentNameOf } from "../poppy/session.js";
import { D1SessionStore } from "../poppy/store.js";

export const session = new Hono<AppEnv>();

/**
 * Who the website is acting as, for the website itself: whether an AI agent drives this browser (a Poppy browser join), what
 * it is called, whether it is a guest or acting for the person, and the scopes the token carries. Auth0 puts the agent in the
 * access token's `act`, not the ID token's, so the website asks here instead of reading its tokens. Not part of the agents' API.
 * A Session the Company has ended answers `session_ended` before this runs (see `poppySession`).
 */
session.get("/", async (c) => {
  const auth = c.get("auth");
  const agent = auth ? agentFromAct(auth.actor) : undefined;
  const body = {
    signed_in: Boolean(auth && !auth.anonymous),
    scopes: auth?.scopes ?? [],
    agent: auth && agent ? { id: agent.id, name: (await agentName(c)) ?? c.get("cls").agent_name, state: auth.anonymous ? "guest" : "signed_in" } : null,
  };
  return json(body, 200, { "cache-control": "private, no-store" });
});

/** The agent's own name for itself, from its client metadata, when the browser's Session is known. Display only. */
async function agentName(c: Context<AppEnv>): Promise<string | null> {
  const visit = c.get("poppy");
  if (!visit?.browser) return null;
  try {
    return agentNameOf((await agentsFor(c.env, c.get("deps")).resolve(visit.key.clientId)).metadata);
  } catch {
    return null;
  }
}

/** Ends the Poppy Session this request is in (§5.5). The agent starts a new one, with a new sid, if it wants to go on. */
session.delete("/", async (c) => {
  const visit = c.get("poppy");
  if (!visit || visit.browser) return errorResponse(new errors.PoppySessionMissing("this request isn't in a Poppy Session"));
  await new D1SessionStore(c.env.DB).end(visit.key);
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
});
