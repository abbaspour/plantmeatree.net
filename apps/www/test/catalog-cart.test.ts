import { describe, expect, it } from "vitest";
import { env, guestToken, harness, userToken } from "./helpers.js";

const h = harness();

const add = (token: string, body: Record<string, unknown>) => h.call("/api/cart/items", { method: "POST", token, json: body });
const cartOf = async (res: Response) => ((await res.json()) as { cart: Cart }).cart;

interface Cart {
  id: string | null;
  items: Array<{ id: string; slug: string; quantity: number; gift_note: string | null; recipient_name: string | null; line_total_cents: number }>;
  subtotal_cents: number;
  gst_cents: number;
  total_cents: number;
}

describe("catalogue", () => {
  it("lists the six seeded trees in display order, publicly and cacheable", async () => {
    const res = await h.call("/api/products");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("public");
    const { products } = (await res.json()) as { products: Array<{ slug: string; price_cents: number; attributes: object; image_url: string | null }> };
    expect(products.map((p) => p.slug)).toEqual([
      "smooth-barked-apple",
      "coast-banksia",
      "waratah",
      "illawarra-flame-tree",
      "magenta-lilly-pilly",
      "port-jackson-fig",
    ]);
    expect(products[0]).toMatchObject({ price_cents: 2900, image_url: "/images/trees/smooth-barked-apple.jpg" });
    expect(typeof products[0]!.attributes).toBe("object");
  });

  it("points photos at the bucket's own host when IMAGES_ORIGIN is set", async () => {
    const vars = env as { IMAGES_ORIGIN?: string };
    vars.IMAGES_ORIGIN = "https://img.plantmeatree.test/";
    try {
      const { products } = (await (await h.call("/api/products")).json()) as { products: Array<{ image_url: string | null }> };
      expect(products[0]!.image_url).toBe("https://img.plantmeatree.test/trees/smooth-barked-apple.jpg");
    } finally {
      delete vars.IMAGES_ORIGIN;
    }
  });

  it("gives every tree a photo credit, because the licences require showing one", async () => {
    const { products } = (await (await h.call("/api/products")).json()) as { products: Array<{ slug: string; image_credit: string | null }> };
    for (const p of products) expect(p.image_credit, p.slug).toMatch(/^Photo: .+, CC (BY|BY-SA|0)[^,]*, via Wikimedia Commons$/);
  });

  it("searches by name or botanical name", async () => {
    const res = await h.call("/api/products?q=banksia");
    const { products } = (await res.json()) as { products: Array<{ slug: string }> };
    expect(products.map((p) => p.slug)).toEqual(["coast-banksia"]);
  });

  it("serves one tree by slug", async () => {
    const res = await h.call("/api/products/waratah");
    expect(await res.json()).toMatchObject({ product: { name: "Waratah", botanical_name: "Telopea speciosissima" } });
  });

  it("404s an unknown tree", async () => {
    const res = await h.call("/api/products/no-such-tree");
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: "product_not_found" });
  });
});

describe("cart", () => {
  it("asks for a token, naming the scope and where the metadata is", async () => {
    const res = await h.call("/api/cart");
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe(
      'Bearer scope="cart:write", resource_metadata="https://www.plantmeatree.test/.well-known/oauth-protected-resource"',
    );
  });

  it("rejects a token without the scope", async () => {
    const { token } = await guestToken();
    const noScope = await (await import("./helpers.js")).makeToken({ sub: "anon@x", anonymous: true, scope: "" });
    const res = await h.call("/api/cart", { token: noScope });
    expect(res.status).toBe(403);
    expect(res.headers.get("www-authenticate")).toContain('error="insufficient_scope"');
    expect(token).toBeTruthy();
  });

  it("rejects a bad or expired token as invalid_token, not as a guest", async () => {
    const expired = await (await import("./helpers.js")).makeToken({ sub: "anon@x", anonymous: true, scope: "cart:write", expiresIn: "-1h" });
    const res = await h.call("/api/cart", { token: expired });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain('error="invalid_token"');
    const wrongAudience = await (await import("./helpers.js")).makeToken({ sub: "anon@x", scope: "cart:write", audience: "https://elsewhere.test" });
    expect((await h.call("/api/cart", { token: wrongAudience })).status).toBe(401);
    expect((await h.call("/api/cart", { token: "not-a-jwt" })).status).toBe(401);
  });

  it("starts empty, and looking doesn't create a cart", async () => {
    const { token } = await guestToken();
    const cart = await cartOf(await h.call("/api/cart", { token }));
    expect(cart).toMatchObject({ id: null, items: [], total_cents: 0 });
  });

  it("adds trees, with GST worked out as one eleventh of the total", async () => {
    const { token } = await guestToken();
    await add(token, { product: "smooth-barked-apple", quantity: 2 }); // 2 × $29
    const res = await add(token, { product: "prd_banksia_integrifolia", quantity: 1 }); // by id; $22
    expect(res.status).toBe(201);
    const cart = await cartOf(res);
    expect(cart.items.map((i) => i.slug)).toEqual(["smooth-barked-apple", "coast-banksia"]);
    expect(cart.total_cents).toBe(8000);
    expect(cart.gst_cents).toBe(727); // 8000 / 11, rounded
    expect(cart.subtotal_cents).toBe(7273);
  });

  it("merges the same tree with the same note, and keeps different notes on separate lines", async () => {
    const { token } = await guestToken();
    await add(token, { product: "waratah", quantity: 1, gift_note: "Happy birthday!", recipient_name: "Mum" });
    await add(token, { product: "waratah", quantity: 2, gift_note: "Happy birthday!", recipient_name: "Mum" });
    const cart = await cartOf(await add(token, { product: "waratah", quantity: 1, gift_note: "Congratulations" }));
    expect(cart.items).toHaveLength(2);
    expect(cart.items[0]).toMatchObject({ quantity: 3, gift_note: "Happy birthday!", recipient_name: "Mum" });
    expect(cart.items[1]).toMatchObject({ quantity: 1, gift_note: "Congratulations", recipient_name: null });
  });

  it("treats an empty note as no note", async () => {
    const { token } = await guestToken();
    await add(token, { product: "waratah", quantity: 1 });
    const cart = await cartOf(await add(token, { product: "waratah", quantity: 1, gift_note: "   " }));
    expect(cart.items).toHaveLength(1);
    expect(cart.items[0]!.quantity).toBe(2);
  });

  it("refuses more than 100 of one line, and bad input", async () => {
    const { token } = await guestToken();
    await add(token, { product: "waratah", quantity: 100 });
    const over = await add(token, { product: "waratah", quantity: 1 });
    expect(over.status).toBe(422);
    expect(await over.json()).toMatchObject({ error: "quantity_limit" });

    expect((await add(token, { product: "waratah", quantity: 0 })).status).toBe(400);
    expect((await add(token, { product: "waratah", quantity: 1.5 })).status).toBe(400);
    expect((await add(token, { product: "waratah", quantity: 1, gift_note: "x".repeat(281) })).status).toBe(400);
    expect((await add(token, { quantity: 1 })).status).toBe(400);
    expect((await add(token, { product: "nope", quantity: 1 })).status).toBe(404);
    const notJson = await h.call("/api/cart/items", { method: "POST", token, body: "{oops" });
    expect(notJson.status).toBe(400);
  });

  it("updates and removes lines", async () => {
    const { token } = await guestToken();
    const first = await cartOf(await add(token, { product: "coast-banksia", quantity: 1, gift_note: "hi" }));
    const id = first.items[0]!.id;

    const patched = await cartOf(await h.call(`/api/cart/items/${id}`, { method: "PATCH", token, json: { quantity: 5, gift_note: null } }));
    expect(patched.items[0]).toMatchObject({ quantity: 5, gift_note: null });
    expect((await h.call(`/api/cart/items/${id}`, { method: "PATCH", token, json: {} })).status).toBe(400);

    const emptied = await cartOf(await h.call(`/api/cart/items/${id}`, { method: "DELETE", token }));
    expect(emptied.items).toEqual([]);
    expect((await h.call(`/api/cart/items/${id}`, { method: "DELETE", token })).status).toBe(404);
  });

  it("keeps each visitor's cart private", async () => {
    const a = await guestToken();
    const b = await guestToken();
    const cartA = await cartOf(await add(a.token, { product: "waratah", quantity: 1 }));
    const itemId = cartA.items[0]!.id;

    expect((await cartOf(await h.call("/api/cart", { token: b.token }))).items).toEqual([]);
    expect((await h.call(`/api/cart/items/${itemId}`, { method: "DELETE", token: b.token })).status).toBe(404);
    expect((await cartOf(await h.call("/api/cart", { token: a.token }))).items).toHaveLength(1);
  });

  it("gives a signed-in user their own cart, separate from a guest's", async () => {
    const guest = await guestToken();
    await add(guest.token, { product: "waratah", quantity: 1 });
    const user = await userToken("auth0|alice");
    expect((await cartOf(await h.call("/api/cart", { token: user }))).items).toEqual([]);
  });
});
