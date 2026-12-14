import { useMemo, useState } from "react";
import { ProductCard } from "../components/ProductCard.js";
import { useTitle } from "../components/Layout.js";
import { ErrorNote, Loading, PageHeading } from "../components/ui.js";
import { useProducts } from "../lib/queries.js";
import { filterTrees, SEASON_LABELS, SIZE_LABELS, type Season, type Size } from "../lib/trees.js";

export function TreesPage() {
  useTitle("Trees");
  const { data: trees, error, isLoading, refetch } = useProducts();
  const [text, setText] = useState("");
  const [size, setSize] = useState<Size | "">("");
  const [season, setSeason] = useState<Season | "">("");

  const shown = useMemo(() => filterTrees(trees ?? [], { text, size, season }), [trees, text, size, season]);
  const filtering = text.trim() !== "" || size !== "" || season !== "";

  return (
    <>
      <PageHeading title="Choose a tree" lead="Every tree is planted in Greater Sydney and looked after for two years. If it doesn't make it, we replace it." />

      <form role="search" aria-label="Filter trees" className="mb-8 grid gap-4 rounded-xl border border-line bg-paper p-4 sm:grid-cols-3" onSubmit={(e) => e.preventDefault()}>
        <div>
          <label htmlFor="q" className="label">Search</label>
          <input id="q" type="search" className="field" placeholder="Waratah, Banksia…" value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <div>
          <label htmlFor="size" className="label">Size when grown</label>
          <select id="size" className="field" value={size} onChange={(e) => setSize(e.target.value as Size | "")}>
            <option value="">Any size</option>
            {(Object.keys(SIZE_LABELS) as Size[]).map((s) => (
              <option key={s} value={s}>{SIZE_LABELS[s]}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="season" className="label">Flowers in</label>
          <select id="season" className="field" value={season} onChange={(e) => setSeason(e.target.value as Season | "")}>
            <option value="">Any season</option>
            {(Object.keys(SEASON_LABELS) as Season[]).map((s) => (
              <option key={s} value={s}>{SEASON_LABELS[s]}</option>
            ))}
          </select>
        </div>
      </form>

      {isLoading && <Loading label="Loading trees" />}
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}

      {/* announce the result of filtering to screen readers */}
      <p className="sr-only" role="status">{trees ? `${shown.length} ${shown.length === 1 ? "tree" : "trees"} shown` : ""}</p>

      {trees && shown.length === 0 && (
        <div className="card p-8 text-center">
          <p className="text-lg">No trees match{filtering ? " those filters" : ""}.</p>
          {filtering && (
            <button type="button" className="btn-secondary mt-4" onClick={() => { setText(""); setSize(""); setSeason(""); }}>
              Clear filters
            </button>
          )}
        </div>
      )}

      <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((t) => (
          <li key={t.id} className="relative">
            <ProductCard product={t} />
          </li>
        ))}
      </ul>
    </>
  );
}
