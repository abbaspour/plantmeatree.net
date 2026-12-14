import { addItem, findOpenCart, getCart, getOrCreateCart, removeItem, updateItem } from "@plantmeatree/core";
import { type AddCartItem, type Cart, DomainError, type UpdateCartItem } from "@plantmeatree/shared";
import type { Actor } from "./actor.js";

/** The actor's open cart, or null when they have none: looking at an empty cart doesn't create one. */
export async function readCart(a: Actor): Promise<Cart | null> {
  const id = a.owner ? await findOpenCart(a.env.DB, a.owner) : null;
  return id ? getCart(a.env.DB, id) : null;
}

export async function addToCart(a: Actor, input: AddCartItem): Promise<{ cart: Cart; itemId: string; productName: string }> {
  if (!a.owner) throw new DomainError("cart_unavailable", "there is no cart to add to", 500);
  const cartId = await getOrCreateCart(a.env.DB, a.owner);
  const { itemId, productName } = await addItem(a.env.DB, cartId, input);
  a.track({
    action: "cart.add",
    resource_type: "cart_item",
    resource_id: itemId,
    summary: `Added ${input.quantity} × ${productName}${input.gift_note ? " with a gift note" : ""}`,
  });
  return { cart: await getCart(a.env.DB, cartId), itemId, productName };
}

/** An item can only be changed in a cart that exists; with none, it's the same "no such item" as a wrong id. */
async function openCartOrNoItem(a: Actor): Promise<string> {
  const id = a.owner ? await findOpenCart(a.env.DB, a.owner) : null;
  if (!id) throw new DomainError("item_not_found", "no such item in your cart", 404);
  return id;
}

export async function changeCartItem(a: Actor, itemId: string, patch: UpdateCartItem): Promise<{ cart: Cart; productName: string }> {
  const cartId = await openCartOrNoItem(a);
  const { productName } = await updateItem(a.env.DB, cartId, itemId, patch);
  a.track({ action: "cart.update", resource_type: "cart_item", resource_id: itemId, summary: `Changed ${productName} in your cart` });
  return { cart: await getCart(a.env.DB, cartId), productName };
}

export async function removeCartItem(a: Actor, itemId: string): Promise<{ cart: Cart; productName: string }> {
  const cartId = await openCartOrNoItem(a);
  const { productName } = await removeItem(a.env.DB, cartId, itemId);
  a.track({ action: "cart.remove", resource_type: "cart_item", resource_id: itemId, summary: `Removed ${productName} from your cart` });
  return { cart: await getCart(a.env.DB, cartId), productName };
}

export interface CartLineRequest {
  /** the existing line this replaces, if any */
  id?: string;
  /** a product id or slug */
  product: string;
  quantity: number;
}

/**
 * Makes the cart hold exactly these lines (UCP updates send the whole list). A line that matches an existing line of
 * the same tree (by id, else by tree) keeps its id and notes; other lines are added, and lines not mentioned are removed. The history
 * gets one entry for the whole change, not one per line.
 */
export async function replaceCartLines(a: Actor, lines: CartLineRequest[]): Promise<{ cart: Cart }> {
  if (!a.owner) throw new DomainError("cart_unavailable", "there is no cart to change", 500);
  const cartId = await getOrCreateCart(a.env.DB, a.owner);
  const current = await getCart(a.env.DB, cartId);
  const keep = new Set<string>();
  for (const line of lines) {
    const ofTree = (i: (typeof current.items)[number]) => i.product_id === line.product || i.slug === line.product;
    // the line it names, else any not-yet-matched line of the same tree (adding it again would add to its quantity)
    const same = (line.id ? current.items.find((i) => i.id === line.id && ofTree(i)) : undefined) ?? current.items.find((i) => !keep.has(i.id) && ofTree(i));
    if (same) {
      keep.add(same.id);
      if (same.quantity !== line.quantity) await updateItem(a.env.DB, cartId, same.id, { quantity: line.quantity });
    } else {
      keep.add((await addItem(a.env.DB, cartId, { product: line.product, quantity: line.quantity })).itemId);
    }
  }
  for (const item of current.items) if (!keep.has(item.id)) await removeItem(a.env.DB, cartId, item.id);
  const cart = await getCart(a.env.DB, cartId);
  a.track({ action: "cart.update", resource_type: "cart", resource_id: cartId, summary: `Changed the cart to ${cart.items.reduce((n, i) => n + i.quantity, 0)} trees` });
  return { cart };
}
