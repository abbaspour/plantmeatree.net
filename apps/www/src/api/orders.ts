import { SCOPES } from "@plantmeatree/shared";
import { Hono } from "hono";
import { myOrders, viewOrder } from "../actions/orders.js";
import type { AppEnv } from "../app-context.js";
import { requireAccount, requireScopes, resourceMetadataUrl } from "../auth.js";
import { apiError, json, signInRequired } from "../http.js";
import { LIVEMODE } from "../stripe/client.js";
import { verifyToken } from "../tokens.js";
import { actorOf } from "./util.js";

export const orders = new Hono<AppEnv>();

orders.get("/", requireAccount(SCOPES.ordersRead), requireScopes(SCOPES.ordersRead), async (c) => {
  return json({ orders: (await myOrders(actorOf(c))).map((o) => ({ ...o, livemode: LIVEMODE })) }, 200, { "cache-control": "no-store" });
});

/**
 * One order. The owner reads it with `orders:read`; a guest reads it with the signed link from their email.
 * Anyone else gets a 404, the same as for an order that doesn't exist.
 */
orders.get("/:id", async (c) => {
  const id = c.req.param("id");
  const token = c.req.query("t");
  const auth = c.get("auth");

  const byLink = token ? await verifyToken(c.env.ORDER_LINK_SECRET, "order", id, token) : false;
  const mayRead = byLink || (auth && !auth.anonymous && auth.scopes.includes(SCOPES.ordersRead));
  if (!mayRead) {
    if (!auth && !token) return signInRequired([SCOPES.ordersRead], resourceMetadataUrl(c.env));
    return apiError(404, "order_not_found");
  }
  const order = await viewOrder(actorOf(c), id, { byLink });
  if (!order) return apiError(404, "order_not_found");
  return json({ order: { ...order, livemode: LIVEMODE } }, 200, { "cache-control": "private, no-store" });
});
