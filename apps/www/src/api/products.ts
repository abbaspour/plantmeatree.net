import { getProduct, listProducts } from "@plantmeatree/core";
import { Hono } from "hono";
import type { AppEnv } from "../app-context.js";
import { apiError, json } from "../http.js";
import { track } from "../track.js";

export const products = new Hono<AppEnv>();

products.get("/", async (c) => {
  const q = c.req.query("q")?.slice(0, 80);
  const items = await listProducts(c.env.DB, q);
  if (q) track(c, { action: "catalog.search", summary: `Searched trees for “${q}”` });
  return json({ products: items }, 200, { "cache-control": "public, max-age=60" });
});

products.get("/:slug", async (c) => {
  const product = await getProduct(c.env.DB, c.req.param("slug"));
  if (!product) return apiError(404, "product_not_found", "no such tree");
  track(c, { action: "product.view", resource_type: "product", resource_id: product.id, summary: `Viewed ${product.name}` });
  return json({ product }, 200, { "cache-control": "public, max-age=60" });
});
