import { useState } from "react";
import { callTool, tellModel, type Host } from "../shared/host.js";
import { Notice, Stepper } from "../shared/ui.js";
import type { Cart, CartData, CheckoutData } from "../shared/types.js";
import { PayPanel } from "./Pay.js";

interface CartResult {
  cart: Cart;
  cart_token: string | null;
}

export function CartView({ host, data }: { host: Host; data: CartData }) {
  const [cart, setCart] = useState<Cart>(data.cart);
  const [token, setToken] = useState<string | null>(data.cart_token);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [checkout, setCheckout] = useState<CheckoutData | null>(null);

  const withToken = (args: Record<string, unknown>) => (token ? { ...args, cart_token: token } : args);

  const change = async (name: string, args: Record<string, unknown>) => {
    setBusy(true);
    setProblem(null);
    const r = await callTool<CartResult>(host, name, withToken(args));
    setBusy(false);
    if (!r.ok) return setProblem(r.message);
    setCart(r.data.cart);
    setToken(r.data.cart_token ?? token);
    setCheckout(null); // the cart changed, so any payment link made from the old one is stale
    void tellModel(host, `${r.text}${r.data.cart_token ? `\n(cart_token: ${r.data.cart_token})` : ""}`);
  };

  const startCheckout = async () => {
    setBusy(true);
    setProblem(null);
    const r = await callTool<CheckoutData>(host, "start_checkout", withToken({}));
    setBusy(false);
    if (!r.ok) return setProblem(r.message);
    setCheckout(r.data);
    setToken(r.data.cart_token ?? token);
    void tellModel(host, `${r.text}`);
  };

  if (cart.items.length === 0) return <p className="muted">Your cart is empty. Choose a tree to plant.</p>;

  return (
    <div className="stack">
      <h2>
        Your cart <span className="muted" style={{ fontWeight: 400 }}>({cart.tree_count} {cart.tree_count === 1 ? "tree" : "trees"})</span>
      </h2>
      <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {cart.items.map((i) => (
          <li key={i.item_id} className="line">
            {i.image_url ? <img src={i.image_url} alt="" /> : <span />}
            <div className="stack" style={{ gap: 4 }}>
              <strong>{i.name}</strong>
              <span className="muted">{i.unit_price} each</span>
              {(i.recipient_name || i.gift_note) && (
                <span className="notice" style={{ fontSize: "0.85rem" }}>
                  {i.recipient_name && <strong>For {i.recipient_name}. </strong>}
                  {i.gift_note && <em>“{i.gift_note}”</em>}
                </span>
              )}
              <div className="row">
                <Stepper value={i.quantity} label={`of ${i.name}`} disabled={busy} onChange={(quantity) => void change("update_cart_item", { item_id: i.item_id, quantity })} />
                <button type="button" className="btn danger" disabled={busy} onClick={() => void change("remove_cart_item", { item_id: i.item_id })}>
                  Remove<span style={{ position: "absolute", left: -9999 }}> {i.name}</span>
                </button>
              </div>
            </div>
            <strong>{i.line_total}</strong>
          </li>
        ))}
      </ul>

      <div className="totals">
        <div className="row spread"><span className="muted">Trees (excluding GST)</span><span>{cart.subtotal}</span></div>
        <div className="row spread"><span className="muted">GST included</span><span>{cart.gst}</span></div>
        <div className="row spread total"><span>Total</span><span>{cart.total}</span></div>
      </div>

      {problem && <Notice problem>{problem}</Notice>}
      {checkout ? (
        <PayPanel host={host} checkoutId={checkout.checkout_id} url={checkout.payment_url} total={checkout.cart.total} cartToken={token} />
      ) : (
        <div className="row">
          <button type="button" className="btn primary" disabled={busy} onClick={() => void startCheckout()}>
            Check out · {cart.total}
          </button>
          <span className="muted">You can pay as a guest.</span>
        </div>
      )}
    </div>
  );
}
