import { checkoutIdOfOrder, getOrderById, orderOwner } from "@plantmeatree/core";
import type { Deps } from "../deps.js";
import type { Env } from "../env.js";
import { contentDigest, signMessage } from "./httpsig.js";
import { businessKey } from "./keys.js";
import { assertFetchable, platformProfile } from "./platform.js";
import { CAPABILITY, negotiate } from "./profile.js";
import { orderView } from "./views.js";

/**
 * Tells a UCP platform about its order: a POST of the whole order to the `webhook_url` in the platform's profile,
 * signed with our key (UCP requires webhooks to be signed). Throws when the platform can't be reached or says no,
 * so the outbox tries again later; `webhookId` is the outbox row's id, so a retry carries the same id.
 */
export async function deliverOrderWebhook(env: Env, deps: Deps, orderId: string, profileUrl: string, webhookId: string): Promise<void> {
  const order = await getOrderById(env.DB, orderId);
  if (!order) throw new Error(`order ${orderId} not found`);
  const platform = await platformProfile(profileUrl, deps);
  const target = platform.capabilities[CAPABILITY.order]?.find((c) => typeof c.config?.webhook_url === "string")?.config?.webhook_url as string | undefined;
  // A platform that gave no webhook address doesn't want these. That is not a failure.
  if (!target) return;
  const key = await businessKey(env);
  if (!key) throw new Error("no UCP signing key is set, and webhooks must be signed");

  const url = assertFetchable(target);
  const owner = await orderOwner(env.DB, orderId);
  const view = await orderView(env, negotiate(platform), order, owner?.user_sub ?? null, await checkoutIdOfOrder(env.DB, orderId));
  const body = new TextEncoder().encode(JSON.stringify(view));
  const headers = new Headers({
    "content-type": "application/json",
    "ucp-agent": `profile="${env.ORIGIN}/.well-known/ucp"`,
    "webhook-id": webhookId,
    "webhook-timestamp": String(Math.floor(Date.now() / 1000)),
    "content-digest": await contentDigest(body),
  });
  Object.entries(await signMessage(key, { method: "POST", url, headers }, ["@method", "@authority", "@path", "ucp-agent", "content-digest", "content-type"])).forEach(([k, v]) => headers.set(k, v));

  const res = await (deps.fetch ?? fetch)(url.href, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`the platform's webhook answered HTTP ${res.status}`);
}
