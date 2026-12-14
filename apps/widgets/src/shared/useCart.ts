import { useCallback, useRef, useState } from "react";
import { callTool, type Host, tellModel } from "./host.js";
import type { Cart } from "./types.js";

interface CartResult {
  cart: Cart;
  cart_token: string | null;
}

/**
 * Adding to the cart from a page. A guest's cart is found by cart_token, and every result carries a fresh one, so the
 * page keeps the latest and hands it back on the next call.
 */
export function useCart(host: Host, initialToken: string | null | undefined) {
  const token = useRef<string | null>(initialToken ?? null);
  const [count, setCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const add = useCallback(
    async (tree: string, quantity: number, extra: { gift_note?: string; recipient_name?: string } = {}): Promise<boolean> => {
      setBusy(true);
      setProblem(null);
      setNotice(null);
      const r = await callTool<CartResult>(host, "add_to_cart", { tree, quantity, ...extra, ...(token.current ? { cart_token: token.current } : {}) });
      setBusy(false);
      if (!r.ok) {
        setProblem(r.message);
        return false;
      }
      token.current = r.data.cart_token ?? token.current;
      setCount(r.data.cart.tree_count);
      setNotice(r.text.split("\n")[0] ?? "Added to your cart.");
      void tellModel(host, `${r.text}${r.data.cart_token ? `\n(cart_token: ${r.data.cart_token})` : ""}`);
      return true;
    },
    [host],
  );

  return { add, busy, count, notice, problem, token: () => token.current };
}
