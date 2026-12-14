import { useState } from "react";
import { askAssistant, type Host } from "../shared/host.js";
import { Prose } from "../shared/format.js";
import type { ProductData } from "../shared/types.js";
import { Notice, Stepper } from "../shared/ui.js";
import { useCart } from "../shared/useCart.js";

const LABELS: Array<[string, string, (v: unknown) => string | null]> = [
  ["Grows to", "mature_height_m", (v) => (v ? `${v} metres` : null)],
  ["Growth", "growth_rate", (v) => (v ? String(v) : null)],
  ["Flowers", "flowering", (v) => (v ? String(v) : null)],
  ["Best planted", "planting_season", (v) => (v ? String(v) : null)],
  ["Sun", "sun", (v) => (v ? String(v) : null)],
  ["Soil", "soil", (v) => (v ? String(v) : null)],
  ["Native to", "native_region", (v) => (v ? String(v) : null)],
];

export function ProductView({ host, data }: { host: Host; data: ProductData }) {
  const t = data.tree;
  const cart = useCart(host, data.cart_token);
  const [quantity, setQuantity] = useState(1);
  const [recipient, setRecipient] = useState("");
  const [note, setNote] = useState("");
  const [added, setAdded] = useState(false);

  const facts = LABELS.map(([label, key, fmt]) => [label, fmt(t.attributes[key])] as const).filter(([, v]) => v);

  const add = async () => {
    setAdded(false);
    const ok = await cart.add(t.slug, quantity, { gift_note: note.trim() || undefined, recipient_name: recipient.trim() || undefined });
    setAdded(ok);
  };

  return (
    <div className="stack">
      <div className="card">
        {t.image_url && <img src={t.image_url} alt={t.image_alt ?? t.name} />}
        <div className="body">
          <h2>{t.name}</h2>
          <span className="latin">{t.botanical_name}</span>
          <span className="price">{t.price}</span>
          <span className="muted">Planting and two years of aftercare. GST included.</span>
          {t.image_credit && <span className="credit">{t.image_credit}</span>}
        </div>
      </div>

      <Prose text={t.description} />

      {facts.length > 0 && (
        <dl className="facts">
          {facts.map(([k, v]) => (
            <div key={k} style={{ display: "contents" }}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}

      <form className="card" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <div className="body">
          <h3>Plant {quantity === 1 ? "this tree" : "these trees"}</h3>
          <Stepper value={quantity} onChange={setQuantity} label="trees" disabled={cart.busy} />
          <div>
            <label htmlFor="recipient">Who is it for? (optional)</label>
            <input id="recipient" value={recipient} maxLength={80} onChange={(e) => setRecipient(e.target.value)} />
          </div>
          <div>
            <label htmlFor="note">Gift note (optional)</label>
            <textarea id="note" rows={2} value={note} maxLength={280} onChange={(e) => setNote(e.target.value)} />
          </div>
          <div className="row">
            <button type="submit" className="btn primary" disabled={cart.busy}>
              {cart.busy ? "Adding…" : `Add to cart · ${t.price}${quantity > 1 ? ` × ${quantity}` : ""}`}
            </button>
          </div>
          {cart.problem && <Notice problem>{cart.problem}</Notice>}
          {added && cart.notice && (
            <>
              <Notice>{cart.notice}</Notice>
              <div className="row">
                <button type="button" className="btn" onClick={() => void askAssistant(host, "Show my cart")}>
                  View cart
                </button>
                <button type="button" className="btn" onClick={() => void askAssistant(host, "Check out")}>
                  Check out
                </button>
              </div>
            </>
          )}
        </div>
      </form>
    </div>
  );
}
