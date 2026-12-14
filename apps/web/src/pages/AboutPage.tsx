import { Link } from "react-router";
import { useTitle } from "../components/Layout.js";
import { PageHeading } from "../components/ui.js";

export function AboutPage() {
  useTitle("About");
  return (
    <div className="max-w-3xl">
      <PageHeading title="About plantmeatree" lead="A small store for planting native Australian trees, and an open-source example of a shop that works for people and for AI assistants." />
      <div className="space-y-5 text-lg leading-relaxed">
        <p>
          Pick a tree, choose how many, add a gift note if it's a present, and pay. Your order comes with a tax invoice, and we write again when your tree is scheduled and when it's planted.
        </p>
        <p>
          Every tree is a species that belongs in Greater Sydney: Smooth-barked Apple, Coast Banksia, Waratah, Illawarra Flame Tree, Magenta Lilly Pilly and Port Jackson Fig. Each is planted in the right season on a suitable site, watered through its first two summers, and replaced free if it doesn't survive.
        </p>
      </div>

      <section className="card mt-10 space-y-3 bg-amber-50 p-6" aria-labelledby="demo-title">
        <h2 id="demo-title" className="text-2xl font-semibold">This is a demo</h2>
        <p>
          plantmeatree is open source and runs in test mode. Payments go through Stripe's test environment, so no card is charged and no tree is actually planted. Prices, trees and ABN are placeholders.
        </p>
      </section>

      <section className="mt-10" aria-labelledby="photos-title">
        <h2 id="photos-title" className="text-2xl font-semibold">Photos</h2>
        <p className="mt-2 text-muted">
          The tree photos are from Wikimedia Commons under Creative Commons licences. Each photographer is credited under their photo on the tree's page.
        </p>
      </section>

      <p className="mt-10"><Link to="/trees" className="btn-primary">Choose a tree</Link></p>
    </div>
  );
}
