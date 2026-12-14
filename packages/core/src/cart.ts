import {
  type AddCartItem,
  type Cart,
  type CartLine,
  type CartOwner,
  DomainError,
  MAX_QUANTITY,
  type UpdateCartItem,
  totalsFromGross,
} from "@plantmeatree/shared";
import { getProduct } from "./catalog.js";
import { imageUrl, newId, nowIso } from "./util.js";

interface CartRow {
  id: string;
}

/** The owner's open cart, created on first use. At most one open cart per owner (unique index). */
export async function getOrCreateCart(db: D1Database, owner: CartOwner): Promise<string> {
  const find = () =>
    db
      .prepare(`SELECT id FROM carts WHERE owner_type = ?1 AND owner_id = ?2 AND status = 'open'`)
      .bind(owner.type, owner.id)
      .first<CartRow>();
  const existing = await find();
  if (existing) return existing.id;
  await db
    .prepare(`INSERT OR IGNORE INTO carts (id, owner_type, owner_id) VALUES (?1, ?2, ?3)`)
    .bind(newId("crt"), owner.type, owner.id)
    .run();
  // A concurrent request may have won the insert; read back whichever row exists.
  const created = await find();
  if (!created) throw new DomainError("cart_unavailable", "could not open a cart", 503);
  return created.id;
}

/** The owner's open cart without creating one. */
export async function findOpenCart(db: D1Database, owner: CartOwner): Promise<string | null> {
  const row = await db
    .prepare(`SELECT id FROM carts WHERE owner_type = ?1 AND owner_id = ?2 AND status = 'open'`)
    .bind(owner.type, owner.id)
    .first<CartRow>();
  return row?.id ?? null;
}

interface LineRow {
  id: string;
  product_id: string;
  slug: string;
  name: string;
  image_key: string | null;
  price_cents: number;
  quantity: number;
  gift_note: string | null;
  recipient_name: string | null;
}

export async function getCart(db: D1Database, cartId: string): Promise<Cart> {
  const { results } = await db
    .prepare(
      `SELECT i.id, i.product_id, p.slug, p.name, p.image_key, p.price_cents, i.quantity, i.gift_note, i.recipient_name
         FROM cart_items i JOIN products p ON p.id = i.product_id
        WHERE i.cart_id = ?1
        ORDER BY i.created_at, i.id`,
    )
    .bind(cartId)
    .all<LineRow>();
  const items: CartLine[] = results.map((r) => ({
    id: r.id,
    product_id: r.product_id,
    slug: r.slug,
    name: r.name,
    image_url: imageUrl(r.image_key),
    unit_price_cents: r.price_cents,
    quantity: r.quantity,
    line_total_cents: r.price_cents * r.quantity,
    gift_note: r.gift_note,
    recipient_name: r.recipient_name,
  }));
  const gross = items.reduce((sum, l) => sum + l.line_total_cents, 0);
  return { id: cartId, items, ...totalsFromGross(gross) };
}

const blankToNull = (v: string | null | undefined): string | null => (v && v.length > 0 ? v : null);

/**
 * Adds trees. The same tree with the same gift note and recipient joins the existing line;
 * a different note is a separate line, so each gift keeps its own message.
 */
export async function addItem(db: D1Database, cartId: string, input: AddCartItem): Promise<{ itemId: string; productName: string }> {
  const product = await getProduct(db, input.product);
  if (!product) throw new DomainError("product_not_found", "no such tree", 404);
  const note = blankToNull(input.gift_note);
  const recipient = blankToNull(input.recipient_name);

  const existing = await db
    .prepare(
      `SELECT id, quantity FROM cart_items
        WHERE cart_id = ?1 AND product_id = ?2
          AND COALESCE(gift_note, '') = COALESCE(?3, '') AND COALESCE(recipient_name, '') = COALESCE(?4, '')`,
    )
    .bind(cartId, product.id, note, recipient)
    .first<{ id: string; quantity: number }>();

  if (existing) {
    const quantity = existing.quantity + input.quantity;
    if (quantity > MAX_QUANTITY) {
      throw new DomainError("quantity_limit", `you can plant at most ${MAX_QUANTITY} of one tree per line`, 422);
    }
    await db.prepare(`UPDATE cart_items SET quantity = ?1 WHERE id = ?2`).bind(quantity, existing.id).run();
    await touch(db, cartId);
    return { itemId: existing.id, productName: product.name };
  }

  const id = newId("itm");
  await db
    .prepare(
      `INSERT INTO cart_items (id, cart_id, product_id, quantity, gift_note, recipient_name) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
    )
    .bind(id, cartId, product.id, input.quantity, note, recipient)
    .run();
  await touch(db, cartId);
  return { itemId: id, productName: product.name };
}

export async function updateItem(db: D1Database, cartId: string, itemId: string, patch: UpdateCartItem): Promise<{ productName: string }> {
  const row = await db
    .prepare(
      `SELECT i.id, i.quantity, i.gift_note, i.recipient_name, p.name
         FROM cart_items i JOIN products p ON p.id = i.product_id
        WHERE i.id = ?1 AND i.cart_id = ?2`,
    )
    .bind(itemId, cartId)
    .first<{ id: string; quantity: number; gift_note: string | null; recipient_name: string | null; name: string }>();
  if (!row) throw new DomainError("item_not_found", "no such item in your cart", 404);
  const quantity = patch.quantity ?? row.quantity;
  const note = patch.gift_note === undefined ? row.gift_note : blankToNull(patch.gift_note);
  const recipient = patch.recipient_name === undefined ? row.recipient_name : blankToNull(patch.recipient_name);
  await db
    .prepare(`UPDATE cart_items SET quantity = ?1, gift_note = ?2, recipient_name = ?3 WHERE id = ?4`)
    .bind(quantity, note, recipient, itemId)
    .run();
  await touch(db, cartId);
  return { productName: row.name };
}

export async function removeItem(db: D1Database, cartId: string, itemId: string): Promise<{ productName: string }> {
  const row = await db
    .prepare(
      `SELECT p.name FROM cart_items i JOIN products p ON p.id = i.product_id WHERE i.id = ?1 AND i.cart_id = ?2`,
    )
    .bind(itemId, cartId)
    .first<{ name: string }>();
  if (!row) throw new DomainError("item_not_found", "no such item in your cart", 404);
  await db.prepare(`DELETE FROM cart_items WHERE id = ?1 AND cart_id = ?2`).bind(itemId, cartId).run();
  await touch(db, cartId);
  return { productName: row.name };
}

async function touch(db: D1Database, cartId: string): Promise<void> {
  await db.prepare(`UPDATE carts SET updated_at = ?1 WHERE id = ?2`).bind(nowIso(), cartId).run();
}

/**
 * Moves a guest's trees into the account's cart when they sign in. Lines that match (same tree,
 * note and recipient) add up, capped at the per-line limit. The guest cart is marked `merged`.
 */
export async function mergeCart(db: D1Database, from: CartOwner, into: CartOwner): Promise<void> {
  const fromId = await findOpenCart(db, from);
  if (!fromId) return;
  const intoId = await getOrCreateCart(db, into);
  if (fromId === intoId) return;

  const { results } = await db
    .prepare(`SELECT product_id, quantity, gift_note, recipient_name FROM cart_items WHERE cart_id = ?1 ORDER BY created_at`)
    .bind(fromId)
    .all<{ product_id: string; quantity: number; gift_note: string | null; recipient_name: string | null }>();

  const stmts: D1PreparedStatement[] = [];
  for (const r of results) {
    stmts.push(
      db
        .prepare(
          `UPDATE cart_items SET quantity = MIN(quantity + ?5, ${MAX_QUANTITY})
            WHERE cart_id = ?1 AND product_id = ?2
              AND COALESCE(gift_note, '') = COALESCE(?3, '') AND COALESCE(recipient_name, '') = COALESCE(?4, '')`,
        )
        .bind(intoId, r.product_id, r.gift_note, r.recipient_name, r.quantity),
      db
        .prepare(
          `INSERT INTO cart_items (id, cart_id, product_id, quantity, gift_note, recipient_name)
           SELECT ?1, ?2, ?3, ?4, ?5, ?6
            WHERE NOT EXISTS (
              SELECT 1 FROM cart_items WHERE cart_id = ?2 AND product_id = ?3
                AND COALESCE(gift_note, '') = COALESCE(?5, '') AND COALESCE(recipient_name, '') = COALESCE(?6, ''))`,
        )
        .bind(newId("itm"), intoId, r.product_id, r.quantity, r.gift_note, r.recipient_name),
    );
  }
  stmts.push(
    db.prepare(`UPDATE carts SET status = 'merged', updated_at = ?1 WHERE id = ?2`).bind(nowIso(), fromId),
    db.prepare(`UPDATE carts SET updated_at = ?1 WHERE id = ?2`).bind(nowIso(), intoId),
  );
  await db.batch(stmts);
}
