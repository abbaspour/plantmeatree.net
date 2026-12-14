import { Link } from "react-router";
import { formatAud } from "../lib/format.js";
import type { Product } from "../lib/types.js";

export function ProductCard({ product: p }: { product: Product }) {
  return (
    <article className="card group relative flex h-full flex-col overflow-hidden transition-shadow focus-within:shadow-md hover:shadow-md">
      <div className="aspect-[4/3] overflow-hidden bg-leaf-50">
        {p.image_url && (
          <img
            src={p.image_url}
            alt={p.image_alt ?? p.name}
            loading="lazy"
            width={800}
            height={600}
            className="size-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        )}
      </div>
      <div className="flex flex-1 flex-col p-5">
        <h3 className="text-xl font-semibold">
          {/* the whole card is the link: its text is the accessible name, the stretched ::after makes it clickable */}
          <Link to={`/trees/${p.slug}`} className="after:absolute after:inset-0 focus-visible:outline-none">
            {p.name}
          </Link>
        </h3>
        <p className="text-sm italic text-muted">{p.botanical_name}</p>
        <p className="mt-3 flex-1 text-base">{p.short_description}</p>
        <p className="mt-4 flex items-baseline justify-between">
          <span className="text-2xl font-semibold text-leaf-700">{formatAud(p.price_cents)}</span>
          <span className="text-sm text-muted">planted &amp; cared for</span>
        </p>
      </div>
    </article>
  );
}
