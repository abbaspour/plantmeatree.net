import { sha256Hex } from "../tokens.js";

/**
 * A skill for Personal Agents, in the Agent Skills format (§9.4): how to combine the API's operations into one task. Served at
 * /skills/buy-a-tree/SKILL.md; its digest is computed from these exact bytes. The operation names are the ones in /openapi.json.
 */
export const BUY_SKILL = `---
name: buy-a-tree
description: Plant a tree (or several) with plantmeatree, as a gift or for yourself, and follow the order afterwards.
---

# Buy a tree

You can do all of this without signing the User in. Sign them in only to look at their orders or history.

1. Find a tree: \`GET /api/products\` (\`listProducts\`, with \`q\` to search) or \`GET /api/products/{slug}\` (\`getProduct\`).
   Prices are in Australian dollars, GST included.
2. Put it in the Session's cart: \`POST /api/cart/items\` (\`addToCart\`) with \`{"product": "<slug>", "quantity": 1}\`.
   For a gift add \`gift_note\` (up to 280 characters) and \`recipient_name\`.
3. Show the User the cart (\`getCart\`) and the total. Change or remove lines with \`updateCartItem\` and \`removeCartItem\`.
4. When the User agrees, \`POST /api/checkout\` (\`startCheckout\`). It charges nothing. It returns \`url\`: a Stripe payment page.
5. Give \`url\` to the User to open in their own browser, and tell them which Company it is. Never open or pay it for them. The page
   is theirs, and expires in an hour.
6. Poll \`GET /api/checkout/{id}\` (\`getCheckout\`) until \`order\` appears. That is the confirmation.
7. To see the order later, sign the User in with the \`orders:read\` scope and call \`listOrders\` or \`getOrder\`.

If you speak UCP, the same purchase is available at \`/.well-known/ucp\`, including paying with a Stripe test instrument.
`;

export const SKILL_PATH = "/skills/buy-a-tree/SKILL.md";

export const skillDigest = async (): Promise<string> => `sha256:${await sha256Hex(BUY_SKILL)}`;
