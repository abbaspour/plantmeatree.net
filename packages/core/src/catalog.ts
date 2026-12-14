import type { Product } from "@plantmeatree/shared";
import { imageUrl } from "./util.js";

interface ProductRow {
  id: string;
  slug: string;
  name: string;
  botanical_name: string;
  short_description: string;
  description_md: string;
  price_cents: number;
  currency: "AUD";
  image_key: string | null;
  image_alt: string | null;
  image_credit: string | null;
  attributes: string;
}

const COLUMNS = `id, slug, name, botanical_name, short_description, description_md, price_cents, currency,
  image_key, image_alt, image_credit, attributes`;

export function toProduct(row: ProductRow): Product {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    botanical_name: row.botanical_name,
    short_description: row.short_description,
    description_md: row.description_md,
    price_cents: row.price_cents,
    currency: row.currency,
    image_url: imageUrl(row.image_key),
    image_alt: row.image_alt,
    image_credit: row.image_credit,
    attributes: JSON.parse(row.attributes) as Record<string, unknown>,
  };
}

/** Active products, in display order. `q` matches name, botanical name or description. */
export async function listProducts(db: D1Database, q?: string): Promise<Product[]> {
  const term = q?.trim();
  const stmt = term
    ? db
        .prepare(
          `SELECT ${COLUMNS} FROM products WHERE active = 1
             AND (name LIKE ?1 OR botanical_name LIKE ?1 OR short_description LIKE ?1)
           ORDER BY sort, name`,
        )
        .bind(`%${term.replace(/[%_]/g, "")}%`)
    : db.prepare(`SELECT ${COLUMNS} FROM products WHERE active = 1 ORDER BY sort, name`);
  const { results } = await stmt.all<ProductRow>();
  return results.map(toProduct);
}

/** One active product by id (`prd_…`) or slug. */
export async function getProduct(db: D1Database, idOrSlug: string): Promise<Product | null> {
  const row = await db
    .prepare(`SELECT ${COLUMNS} FROM products WHERE active = 1 AND (id = ?1 OR slug = ?1)`)
    .bind(idOrSlug)
    .first<ProductRow>();
  return row ? toProduct(row) : null;
}
