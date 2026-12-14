import { getUserProfile, listHistory } from "@plantmeatree/core";
import { CHANNELS, INTERACTION_ACTIONS, SCOPES } from "@plantmeatree/shared";
import { Hono } from "hono";
import type { AppEnv } from "../app-context.js";
import { requireAccount, requireScopes, syncSignedIn } from "../auth.js";
import { apiError, json } from "../http.js";

export const me = new Hono<AppEnv>();

/**
 * Who the caller is, for anyone: the profile when signed in, and for a guest or a caller with no token, what they may do. A guest
 * is an anonymous token or a Poppy Session with no sign-in. `user` stays as the website reads it. Nothing here names a guest.
 */
me.get("/", syncSignedIn, async (c) => {
  const auth = c.get("auth");
  const poppy = c.get("poppy");
  const cls = c.get("cls");
  const signedIn = Boolean(auth && !auth.anonymous);
  const user = signedIn ? await getUserProfile(c.env.DB, auth!.sub) : null;
  const guest = signedIn ? null : auth ? { kind: "anonymous_session" } : poppy ? { kind: "poppy_session" } : null;
  return json(
    {
      signed_in: signedIn,
      user,
      guest,
      // a signed-out Session may use its own cart, so it can do what a guest's token can
      scopes: auth?.scopes ?? (poppy ? [SCOPES.cartWrite] : []),
      agent: cls.agent_id ? { id: cls.agent_id, name: cls.agent_name } : null,
      channel: cls.channel,
      server_time: new Date().toISOString(),
    },
    200,
    { "cache-control": "private, no-store" },
  );
});

/** Everything done on this account, directly or through an agent, including as a guest before signing in. */
me.get("/history", requireAccount(SCOPES.historyRead), requireScopes(SCOPES.historyRead), async (c) => {
  const channel = c.req.query("channel");
  const action = c.req.query("action");
  if (channel && !(CHANNELS as readonly string[]).includes(channel)) return apiError(400, "invalid_request", "unknown channel");
  if (action && !(INTERACTION_ACTIONS as readonly string[]).includes(action)) return apiError(400, "invalid_request", "unknown action");
  const limit = Number(c.req.query("limit") ?? 25);
  if (!Number.isInteger(limit) || limit < 1) return apiError(400, "invalid_request", "limit must be a positive integer");
  const page = await listHistory(c.env.DB, c.get("auth")!.sub, { limit, cursor: c.req.query("cursor"), channel, action });
  return json(page, 200, { "cache-control": "private, no-store" });
});
