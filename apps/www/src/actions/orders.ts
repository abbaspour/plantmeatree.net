import { getOrderById, listOrders, orderOwner } from "@plantmeatree/core";
import type { Order } from "@plantmeatree/shared";
import type { Actor } from "./actor.js";

/** The signed-in person's orders, newest first. */
export async function myOrders(a: Actor): Promise<Order[]> {
  return a.sub ? listOrders(a.env.DB, a.sub) : [];
}

/**
 * One order, for someone allowed to see it: its owner, or (`byLink`) a guest holding the signed link from their
 * email, which the caller has already checked. Null when there is no such order for them: someone else's order looks
 * exactly like one that doesn't exist.
 */
export async function viewOrder(a: Actor, id: string, opts: { byLink?: boolean } = {}): Promise<Order | null> {
  if (!opts.byLink) {
    const owner = a.sub ? await orderOwner(a.env.DB, id) : null;
    if (!a.sub || owner?.user_sub !== a.sub) return null;
  }
  const order = await getOrderById(a.env.DB, id);
  if (order) a.track({ action: "order.view", resource_type: "order", resource_id: id, summary: `Viewed order ${id}` });
  return order;
}
