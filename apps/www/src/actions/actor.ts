import type { Classification } from "@plantmeatree/channel";
import type { CartOwner } from "@plantmeatree/shared";
import type { Deps } from "../deps.js";
import type { Env } from "../env.js";
import type { TrackInput } from "../track.js";

/**
 * Who is doing something, and how to write it into their history. Each channel builds one from its own kind of
 * request (a bearer token, an MCP call, a signed UCP request), and the store actions in this folder take it. The
 * actions hold the rules (what a cart may contain, who may see an order, what the history says); a channel only
 * decides who the actor is and how to show the result.
 */
export interface Actor {
  env: Env;
  deps: Deps;
  /** whose cart this is; null for a visitor who has no cart yet */
  owner: CartOwner | null;
  /** the signed-in account, null for a guest */
  sub: string | null;
  /** the account's verified email, offered to Stripe as the buyer's address */
  email: string | undefined;
  /** how the request looks to the history log (channel and agent) */
  cls: Classification;
  /** adds one line to the person's history, after the response */
  track(i: TrackInput): void;
}
