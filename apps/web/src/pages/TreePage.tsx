import { MAX_GIFT_NOTE, MAX_QUANTITY, MAX_RECIPIENT_NAME, SCOPES } from "@plantmeatree/shared";
import { type FormEvent, useState } from "react";
import { Link, useParams } from "react-router";
import { can, useSession } from "../auth/session.js";
import { NotForAgent } from "../components/AgentBanner.js";
import { useCartUi } from "../components/CartDrawer.js";
import { useTitle } from "../components/Layout.js";
import { ErrorNote, Loading, QuantityStepper } from "../components/ui.js";
import { isApiError } from "../lib/api.js";
import { formatAud } from "../lib/format.js";
import { Prose } from "../lib/markdown.js";
import { useAddToCart, useProduct } from "../lib/queries.js";
import { attributesOf, type Product } from "../lib/types.js";

function facts(p: Product): Array<[string, string]> {
  const a = attributesOf(p);
  const rows: Array<[string, string | undefined]> = [
    ["Grows to", a.mature_height_m ? `${a.mature_height_m} metres` : undefined],
    ["Growth", a.growth_rate],
    ["Flowers", a.flowering],
    ["Best planted", a.planting_season],
    ["Sun", a.sun],
    ["Soil", a.soil],
    ["Native to", a.native_region],
    ["Visitors", a.wildlife?.length ? a.wildlife.join(", ") : undefined],
    ["Carbon", a.co2_kg_20y ? `about ${a.co2_kg_20y} kg of CO₂ over 20 years` : undefined],
  ];
  return rows.filter((r): r is [string, string] => Boolean(r[1]));
}

export function TreePage() {
  const { slug } = useParams();
  const { data: tree, error, isLoading, refetch } = useProduct(slug);
  useTitle(tree?.name ?? "Tree");

  const add = useAddToCart();
  const session = useSession();
  const cartUi = useCartUi();
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState("");
  const [recipient, setRecipient] = useState("");
  const [added, setAdded] = useState(false);

  if (isLoading) return <Loading label="Loading tree" />;
  if (isApiError(error, "product_not_found")) {
    return (
      <div className="card p-8 text-center">
        <h1 className="text-2xl font-semibold">We couldn't find that tree</h1>
        <Link to="/trees" className="btn-primary mt-4">See all trees</Link>
      </div>
    );
  }
  if (error || !tree) return <ErrorNote error={error} onRetry={() => void refetch()} />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setAdded(false);
    add.mutate(
      {
        product: tree.slug,
        quantity,
        gift_note: note.trim() || undefined,
        recipient_name: recipient.trim() || undefined,
      },
      {
        onSuccess: () => {
          setAdded(true);
          cartUi.open();
        },
      },
    );
  };

  return (
    <article>
      <nav aria-label="Breadcrumb" className="mb-6 text-sm">
        <Link to="/trees" className="link">← All trees</Link>
      </nav>

      <div className="grid gap-10 lg:grid-cols-2">
        <div>
          <figure>
            {tree.image_url && <img src={tree.image_url} alt={tree.image_alt ?? tree.name} width={1600} height={1200} className="w-full rounded-2xl bg-leaf-50 object-cover" />}
            {tree.image_credit && <figcaption className="mt-2 text-xs text-muted">{tree.image_credit}</figcaption>}
          </figure>
        </div>

        <div>
          <h1 className="text-4xl font-semibold tracking-tight">{tree.name}</h1>
          <p className="mt-1 text-lg italic text-muted">{tree.botanical_name}</p>
          <p className="mt-4 text-3xl font-semibold text-leaf-700">{formatAud(tree.price_cents)}</p>
          <p className="text-sm text-muted">Planting and two years of aftercare. GST included.</p>

          {!can(session, SCOPES.cartWrite) ? (
            <div className="mt-6"><NotForAgent what="add trees to the cart" /></div>
          ) : (
            <form onSubmit={submit} className="card mt-6 space-y-5 p-5" aria-label={`Add ${tree.name} to your cart`}>
              <QuantityStepper value={quantity} onChange={setQuantity} max={MAX_QUANTITY} label="How many trees" disabled={add.isPending} />

              <div>
                <label htmlFor="recipient" className="label">Who is it for? <span className="font-normal text-muted">(optional)</span></label>
                <input id="recipient" className="field" maxLength={MAX_RECIPIENT_NAME} autoComplete="off" value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="Mum" />
              </div>

              <div>
                <label htmlFor="note" className="label">Gift note <span className="font-normal text-muted">(optional)</span></label>
                <textarea id="note" className="field min-h-24" maxLength={MAX_GIFT_NOTE} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Happy birthday! Now there's a tree with your name on it." aria-describedby="note-count" />
                <p id="note-count" className="hint text-right">{note.length} / {MAX_GIFT_NOTE}</p>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <button type="submit" className="btn-primary" disabled={add.isPending}>
                  {add.isPending ? "Adding…" : `Add to cart · ${formatAud(tree.price_cents * quantity)}`}
                </button>
                <p aria-live="polite" className="text-sm font-medium text-leaf-700">{added && !add.isPending ? "Added to your cart." : ""}</p>
              </div>
              {add.error && <ErrorNote error={add.error} />}
            </form>
          )}
        </div>
      </div>

      <div className="mt-14 grid gap-10 lg:grid-cols-5">
        <section className="lg:col-span-3" aria-labelledby="about-tree">
          <h2 id="about-tree" className="mb-4 text-2xl font-semibold">About this tree</h2>
          <Prose text={tree.description_md} className="text-lg leading-relaxed" />
        </section>
        <section className="lg:col-span-2" aria-labelledby="facts">
          <h2 id="facts" className="mb-4 text-2xl font-semibold">At a glance</h2>
          <dl className="card divide-y divide-line">
            {facts(tree).map(([k, v]) => (
              <div key={k} className="grid grid-cols-3 gap-3 px-4 py-3">
                <dt className="font-semibold">{k}</dt>
                <dd className="col-span-2 text-muted">{v}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </article>
  );
}
