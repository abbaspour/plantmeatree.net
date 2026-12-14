import { Link } from "react-router";
import { useTitle } from "../components/Layout.js";
import { PageHeading } from "../components/ui.js";

/** The returns and refunds policy, at /returns. Google Merchant Center links to it. */
export function ReturnsPage() {
  useTitle("Returns and refunds");
  return (
    <div className="max-w-3xl">
      <PageHeading
        title="Returns and refunds"
        lead="When you buy a tree, we plant it for you. Nothing is posted to you, so there's nothing to send back. Here is what we do when something goes wrong."
      />
      <div className="space-y-10 text-lg leading-relaxed">
        <section aria-labelledby="defective-title" className="space-y-3">
          <h2 id="defective-title" className="text-2xl font-semibold">We accept returns for defective products only</h2>
          <p>A tree counts as defective if:</p>
          <ul className="list-disc space-y-1.5 pl-6">
            <li>we didn't plant it, or we planted a different species from the one you ordered;</li>
            <li>it doesn't survive its first two years;</li>
            <li>your order, tax invoice or gift note has a mistake that we made.</li>
          </ul>
          <p>
            We fix it by planting your tree again, by correcting the order, or by refunding what you paid for that tree. Refunds go back to the card you paid with.
          </p>
        </section>

        <section aria-labelledby="exchanges-title" className="space-y-3">
          <h2 id="exchanges-title" className="text-2xl font-semibold">We don't accept exchanges</h2>
          <p>
            Once a tree is ordered, we can't swap it for a different species or a different number of trees. We also don't give refunds for a change of mind.
          </p>
        </section>

        <section aria-labelledby="ask-title" className="space-y-3">
          <h2 id="ask-title" className="text-2xl font-semibold">How to ask</h2>
          <p>
            Email{" "}
            <a className="underline underline-offset-2" href="mailto:orders@plantmeatree.net">orders@plantmeatree.net</a>{" "}
            with your order number (you'll find it in your confirmation email and on{" "}
            <Link className="underline underline-offset-2" to="/account/orders">your orders</Link>) and tell us what went wrong. There's nothing to send back.
          </p>
        </section>

        <section aria-labelledby="acl-title" className="card space-y-3 bg-leaf-50 p-6">
          <h2 id="acl-title" className="text-2xl font-semibold">Your rights under Australian Consumer Law</h2>
          <p>
            Our goods and services come with guarantees that cannot be excluded under the Australian Consumer Law. Nothing in this policy limits those rights.
          </p>
        </section>

        <p className="text-base text-muted">Last updated 9 December 2026.</p>
      </div>
    </div>
  );
}
