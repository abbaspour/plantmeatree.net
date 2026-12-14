import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { SCOPES } from "@plantmeatree/shared";
import { can, useSession } from "../auth/session.js";
import { NotForAgent } from "../components/AgentBanner.js";
import { useTitle } from "../components/Layout.js";
import { ErrorNote, Loading, PageHeading } from "../components/ui.js";
import { isApiError } from "../lib/api.js";
import { formatAud } from "../lib/format.js";
import { useCart, useStartCheckout } from "../lib/queries.js";
import { CartTotals } from "./CartPage.js";

/**
 * Review, then hand over to Stripe's own page for the card. We never see card details. Name and email are
 * optional here because Stripe asks for the email anyway; if we know it already, it is filled in.
 */
export function CheckoutPage() {
  useTitle("Check out");
  const session = useSession();
  const { data: cart, error, isLoading, refetch } = useCart();
  const start = useStartCheckout();
  const [name, setName] = useState(session.user?.name ?? "");
  const [email, setEmail] = useState(session.user?.email ?? "");

  if (!can(session, SCOPES.cartWrite)) return <NotForAgent what="check out" />;
  if (isLoading) return <Loading label="Loading your cart" />;
  if (error || !cart) return <ErrorNote error={error} onRetry={() => void refetch()} />;

  if (cart.items.length === 0) {
    return (
      <div className="card p-10 text-center">
        <p className="text-lg">There is nothing to check out yet.</p>
        <Link to="/trees" className="btn-primary mt-5">Choose a tree</Link>
      </div>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    start.mutate(
      { name: name.trim() || undefined, email: email.trim() || undefined },
      // Stripe's page. The browser goes there and comes back to /checkout/<id>/done.
      { onSuccess: ({ url }) => window.location.assign(url) },
    );
  };

  const problem = isApiError(start.error, "cart_empty")
    ? "Your cart is empty."
    : isApiError(start.error, "payment_provider_error")
      ? "We couldn't reach the payment provider. Please try again in a moment."
      : null;

  return (
    <>
      <PageHeading title="Check out" />
      <div className="grid gap-8 lg:grid-cols-5">
        <form onSubmit={submit} className="space-y-6 lg:col-span-3" aria-label="Your details">
          <section className="card space-y-4 p-5">
            <h2 className="text-xl font-semibold">Your details <span className="text-base font-normal text-muted">(optional)</span></h2>
            <p className="text-sm text-muted">We send the tax invoice and updates to your email. Stripe asks for it on the next page if you leave it blank.</p>
            <div>
              <label htmlFor="name" className="label">Name</label>
              <input id="name" className="field" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            </div>
            <div>
              <label htmlFor="email" className="label">Email</label>
              <input id="email" type="email" className="field" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} />
            </div>
          </section>

          <section className="card space-y-3 bg-amber-50 p-5">
            <h2 className="text-lg font-semibold">This is a test store</h2>
            <p className="text-sm">
              Payment runs in Stripe's test mode. On the next page use the card <strong>4242 4242 4242 4242</strong>, any future expiry date and any three digits. Nothing is charged.
            </p>
          </section>

          {(problem || start.error) && (problem ? <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-red-900">{problem}</p> : <ErrorNote error={start.error} />)}

          <button type="submit" className="btn-primary w-full sm:w-auto" disabled={start.isPending || start.isSuccess}>
            {start.isPending || start.isSuccess ? "Taking you to Stripe…" : `Pay ${formatAud(cart.total_cents)} securely with Stripe`}
          </button>
        </form>

        <aside className="card h-fit space-y-5 p-5 lg:col-span-2" aria-label="Order summary">
          <h2 className="text-xl font-semibold">Your trees</h2>
          <ul className="divide-y divide-line">
            {cart.items.map((i) => (
              <li key={i.id} className="flex justify-between gap-3 py-3">
                <div>
                  <p className="font-semibold">{i.quantity} × {i.name}</p>
                  {(i.recipient_name || i.gift_note) && (
                    <p className="text-sm text-muted">
                      {i.recipient_name && <>For {i.recipient_name}. </>}
                      {i.gift_note && <span className="italic">“{i.gift_note}”</span>}
                    </p>
                  )}
                </div>
                <p>{formatAud(i.line_total_cents)}</p>
              </li>
            ))}
          </ul>
          <CartTotals cart={cart} />
          <Link to="/cart" className="link text-sm">Change your cart</Link>
        </aside>
      </div>
    </>
  );
}
