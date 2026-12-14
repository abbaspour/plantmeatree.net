import { Link } from "react-router";
import { ProductCard } from "../components/ProductCard.js";
import { useTitle } from "../components/Layout.js";
import { ErrorNote, Loading } from "../components/ui.js";
import { formatAud } from "../lib/format.js";
import { useProducts } from "../lib/queries.js";

const steps = [
  { n: "1", title: "Choose a tree", text: "Six native species that thrive around Sydney, each with a story and a planting season." },
  { n: "2", title: "Add a note", text: "Planting one as a gift? Write a message and the name of who it's for. We put it on the order." },
  { n: "3", title: "We plant it", text: "We plant your tree, look after it for two years, and email you an invoice and updates." },
];

export function HomePage() {
  useTitle("");
  const { data: trees, error, isLoading, refetch } = useProducts();
  const cheapest = trees?.length ? Math.min(...trees.map((t) => t.price_cents)) : null;

  return (
    <div className="space-y-20">
      <section className="grid items-center gap-10 lg:grid-cols-2" aria-labelledby="hero-title">
        <div>
          <p className="mb-3 text-sm font-semibold uppercase tracking-widest text-leaf-700">Native trees for Sydney</p>
          <h1 id="hero-title" className="text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
            Plant a tree. Give it a story.
          </h1>
          <p className="mt-5 max-w-xl text-lg text-muted">
            Pick a native tree, add a gift note if you like, and we plant it, water it through its first two summers, and replace it free if it doesn't survive.
            {cheapest !== null && <> From {formatAud(cheapest)}.</>}
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link to="/trees" className="btn-primary">
              Choose a tree
            </Link>
            <a href="#how" className="btn-secondary">
              How it works
            </a>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3" aria-hidden>
          {(trees ?? []).slice(0, 4).map((t, i) => (
            <div key={t.id} className={`overflow-hidden rounded-2xl bg-leaf-50 ${i % 2 === 1 ? "translate-y-6" : ""}`}>
              {t.image_url && <img src={t.image_url} alt="" className="aspect-square size-full object-cover" />}
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="featured-title">
        <div className="mb-6 flex items-end justify-between gap-4">
          <h2 id="featured-title" className="text-3xl font-semibold">Pick a favourite</h2>
          <Link to="/trees" className="link">See all trees</Link>
        </div>
        {isLoading && <Loading label="Loading trees" />}
        {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
        <div className="relative grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {(trees ?? []).slice(0, 3).map((t) => (
            <div key={t.id} className="relative">
              <ProductCard product={t} />
            </div>
          ))}
        </div>
      </section>

      <section id="how" aria-labelledby="how-title" className="scroll-mt-24">
        <h2 id="how-title" className="mb-8 text-3xl font-semibold">How it works</h2>
        <ol className="grid gap-6 md:grid-cols-3">
          {steps.map((s) => (
            <li key={s.n} className="card p-6">
              <span aria-hidden className="mb-4 grid size-10 place-items-center rounded-full bg-leaf-700 font-serif text-lg font-semibold text-white">{s.n}</span>
              <h3 className="text-xl font-semibold">{s.title}</h3>
              <p className="mt-2 text-muted">{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="card flex flex-col items-start gap-4 bg-leaf-50 p-8 sm:flex-row sm:items-center sm:justify-between" aria-labelledby="agents-title">
        <div>
          <h2 id="agents-title" className="text-2xl font-semibold">Shop from your AI assistant</h2>
          <p className="mt-2 max-w-2xl text-muted">
            ChatGPT, Claude, Gemini and personal agents like Muse can browse our trees and fill a cart for you. You always pay yourself.
          </p>
        </div>
        <Link to="/agents" className="btn-secondary shrink-0">
          How it works
        </Link>
      </section>
    </div>
  );
}
