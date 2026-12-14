import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { useTitle } from "../components/Layout.js";
import { Loading } from "../components/ui.js";
import { useQueryClient } from "@tanstack/react-query";
import { keys, useCheckoutStatus } from "../lib/queries.js";

/** After a payment is the order made by Stripe's webhook, a moment later: wait for it, then link to it. */
const GIVE_UP_AFTER_MS = 60_000;

export function CheckoutDonePage() {
  useTitle("Thank you");
  const { id } = useParams();
  const { data, error } = useCheckoutStatus(id);
  const qc = useQueryClient();
  const [waitedTooLong, setWaitedTooLong] = useState(false);

  // The cart was emptied by the payment; show that everywhere the cart appears
  useEffect(() => {
    if (data?.order) void qc.invalidateQueries({ queryKey: keys.cart });
  }, [data?.order, qc]);

  useEffect(() => {
    const t = window.setTimeout(() => setWaitedTooLong(true), GIVE_UP_AFTER_MS);
    return () => window.clearTimeout(t);
  }, []);

  const orderPath = data?.order ? new URL(data.order.url, window.location.origin) : null;

  return (
    <div className="mx-auto max-w-2xl text-center">
      {orderPath ? (
        <>
          <p aria-hidden className="mb-4 text-5xl">🌳</p>
          <h1 className="text-4xl font-semibold">Thank you. Your tree is on its way.</h1>
          <p className="mt-4 text-lg text-muted">
            Your payment went through. We've emailed your tax invoice and will write again when your tree is scheduled and when it's planted.
          </p>
          <Link to={orderPath.pathname + orderPath.search} className="btn-primary mt-8">View your order</Link>
        </>
      ) : error || waitedTooLong ? (
        <>
          <h1 className="text-3xl font-semibold">Thank you</h1>
          <p className="mt-4 text-lg text-muted">
            If your payment went through, your invoice and a link to your order are on their way by email. It can take a minute or two to arrive.
          </p>
          <Link to="/trees" className="btn-secondary mt-8">Back to the trees</Link>
        </>
      ) : (
        <>
          <h1 className="sr-only">Confirming your payment</h1>
          <Loading label="Confirming your payment" />
          <p className="text-muted">This usually takes a few seconds. You can close this page: we'll email you either way.</p>
        </>
      )}
    </div>
  );
}
