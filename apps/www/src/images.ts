import { Hono } from "hono";
import type { AppEnv } from "./app-context.js";
import { apiError } from "./http.js";

/**
 * Product photos from R2, e.g. /images/trees/waratah.jpg. Local development only: deployed, photos come straight from the
 * bucket's custom domain (IMAGES_ORIGIN) and never reach this Worker.
 */
export const images = new Hono<AppEnv>();

images.get("/*", async (c) => {
  const key = decodeURIComponent(new URL(c.req.url).pathname.replace(/^\/images\//, ""));
  if (!key || key.includes("..")) return apiError(404, "not_found");
  const object = await c.env.IMAGES.get(key);
  if (!object) return apiError(404, "not_found");
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("cache-control", "public, max-age=86400");
  return new Response(object.body, { headers });
});
