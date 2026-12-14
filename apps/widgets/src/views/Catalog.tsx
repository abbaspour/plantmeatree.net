import { askAssistant, type Host } from "../shared/host.js";
import { plural } from "../shared/format.js";
import { Notice } from "../shared/ui.js";
import type { CatalogData, Tree } from "../shared/types.js";
import { useCart } from "../shared/useCart.js";

export function CatalogView({ host, data }: { host: Host; data: CatalogData }) {
  const cart = useCart(host, data.cart_token);

  return (
    <div className="stack">
      <div className="row spread">
        <h2>{data.query ? `Trees matching “${data.query}”` : "Native trees to plant"}</h2>
        {cart.count ? (
          <span className="row">
            <span className="badge">{plural(cart.count, "tree")} in your cart</span>
            <button type="button" className="btn" onClick={() => void askAssistant(host, "Show my cart")}>
              View cart
            </button>
          </span>
        ) : null}
      </div>
      {cart.notice && <Notice>{cart.notice}</Notice>}
      {cart.problem && <Notice problem>{cart.problem}</Notice>}
      {data.trees.length === 0 && <p className="muted">No trees match that.</p>}
      <ul className="grid" style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {data.trees.map((t) => (
          <li key={t.id} className="card">
            <TreeCard tree={t} busy={cart.busy} onAdd={() => void cart.add(t.slug, 1)} onDetails={() => void askAssistant(host, `Tell me more about the ${t.name}`)} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function TreeCard({ tree: t, busy, onAdd, onDetails }: { tree: Tree; busy: boolean; onAdd: () => void; onDetails: () => void }) {
  return (
    <>
      {t.image_url && <img src={t.image_url} alt={t.image_alt ?? t.name} loading="lazy" />}
      <div className="body">
        <h3>{t.name}</h3>
        <span className="latin">{t.botanical_name}</span>
        <span className="muted">{t.short_description}</span>
        <span className="price">{t.price}</span>
        <div className="row">
          <button type="button" className="btn" onClick={onDetails}>
            Details<span style={{ position: "absolute", left: -9999 }}> about {t.name}</span>
          </button>
          <button type="button" className="btn primary" disabled={busy} onClick={onAdd}>
            Add to cart<span style={{ position: "absolute", left: -9999 }}>: {t.name}</span>
          </button>
        </div>
      </div>
    </>
  );
}
