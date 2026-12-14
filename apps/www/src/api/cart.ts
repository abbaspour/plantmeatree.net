import { AddCartItemSchema, SCOPES, UpdateCartItemSchema, totalsFromGross } from "@plantmeatree/shared";
import { Hono } from "hono";
import { addToCart, changeCartItem, readCart, removeCartItem } from "../actions/cart.js";
import type { AppEnv } from "../app-context.js";
import { requireScopes } from "../auth.js";
import { json } from "../http.js";
import { actorOf, parseBody } from "./util.js";

export const cart = new Hono<AppEnv>();
cart.use("*", requireScopes(SCOPES.cartWrite));

const noStore = { "cache-control": "no-store" };

cart.get("/", async (c) => {
  const found = await readCart(actorOf(c));
  return json({ cart: found ?? { id: null, items: [], ...totalsFromGross(0) }, server_time: new Date().toISOString() }, 200, noStore);
});

cart.post("/items", async (c) => {
  const input = await parseBody(c, AddCartItemSchema);
  const { cart, itemId, productName } = await addToCart(actorOf(c), input);
  return json({ cart, item_id: itemId, product_name: productName }, 201, noStore);
});

cart.patch("/items/:id", async (c) => {
  const patch = await parseBody(c, UpdateCartItemSchema);
  const { cart, productName } = await changeCartItem(actorOf(c), c.req.param("id"), patch);
  return json({ cart, product_name: productName }, 200, noStore);
});

cart.delete("/items/:id", async (c) => {
  const { cart, productName } = await removeCartItem(actorOf(c), c.req.param("id"));
  return json({ cart, product_name: productName }, 200, noStore);
});
