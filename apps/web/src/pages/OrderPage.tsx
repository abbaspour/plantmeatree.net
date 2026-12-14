import { Link, useParams, useSearchParams } from "react-router";
import { useSession } from "../auth/session.js";
import { useTitle } from "../components/Layout.js";
import { ErrorNote, Loading, OrderProgress, StatusBadge } from "../components/ui.js";
import { isApiError } from "../lib/api.js";
import { channelLabel } from "../lib/channels.js";
import { formatAud, formatDateTime } from "../lib/format.js";
import { useOrder } from "../lib/queries.js";

/**
 * One order. An account owner sees it by signing in; a guest opens the signed link from their email
 * (`?t=...`). Anyone else gets "not found", the same as for an order that doesn't exist.
 */
export function OrderPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const token = params.get("t") ?? undefined;
  const session = useSession();
  const { data: order, error, isLoading, refetch } = useOrder(id, token);
  useTitle(order ? `Order ${order.id}` : "Order");

  if (isLoading || (session.status === "loading" && !token)) return <Loading label="Loading your order" />;

  if (isApiError(error, "sign_in_required") || (isApiError(error) && error.status === 401)) {
    return (
      <div className="card mx-auto max-w-lg p-8 text-center">
        <h1 className="text-2xl font-semibold">Sign in to see this order</h1>
        <p className="mt-3 text-muted">Orders are private. If you bought as a guest, use the link in your order email.</p>
        <button type="button" className="btn-primary mt-5" onClick={() => void session.login()}>Sign in</button>
      </div>
    );
  }
  if (isApiError(error, "order_not_found")) {
    return (
      <div className="card mx-auto max-w-lg p-8 text-center">
        <h1 className="text-2xl font-semibold">We couldn't find that order</h1>
        <p className="mt-3 text-muted">If you bought as a guest, open the link in your order email: it includes a private key for this page.</p>
        <Link to="/trees" className="btn-secondary mt-5">Back to the trees</Link>
      </div>
    );
  }
  if (error || !order) return <ErrorNote error={error} onRetry={() => void refetch()} />;

  return (
    <article className="mx-auto max-w-3xl">
      <header className="mb-8">
        <p className="text-sm font-semibold uppercase tracking-widest text-leaf-700">Order</p>
        <h1 className="mt-1 flex flex-wrap items-center gap-3 text-3xl font-semibold">
          {order.id} <StatusBadge status={order.status} />
        </h1>
        <p className="mt-2 text-muted">
          {order.paid_at ? `Paid ${formatDateTime(order.paid_at)}` : `Started ${formatDateTime(order.created_at)}`}
          {order.channel && order.channel !== "web" && <> · placed through {channelLabel(order.channel).toLowerCase()}</>}
        </p>
        <div className="mt-4"><OrderProgress status={order.status} /></div>
      </header>

      <ul className="card divide-y divide-line">
        {order.items.map((i, n) => (
          <li key={n} className="flex justify-between gap-4 p-5">
            <div>
              <p className="text-lg font-semibold">{i.quantity} × {i.product_name}</p>
              <p className="text-sm italic text-muted">{i.botanical_name}</p>
              {(i.recipient_name || i.gift_note) && (
                <p className="mt-2 rounded-lg bg-leaf-50 p-3 text-sm">
                  {i.recipient_name && <span className="font-semibold">For {i.recipient_name}. </span>}
                  {i.gift_note && <span className="italic">“{i.gift_note}”</span>}
                </p>
              )}
            </div>
            <p className="font-semibold">{formatAud(i.unit_price_cents * i.quantity)}</p>
          </li>
        ))}
      </ul>

      <dl className="card mt-6 space-y-2 p-5">
        <div className="flex justify-between"><dt className="text-muted">Trees (excluding GST)</dt><dd>{formatAud(order.subtotal_cents)}</dd></div>
        <div className="flex justify-between"><dt className="text-muted">GST included</dt><dd>{formatAud(order.gst_cents)}</dd></div>
        <div className="flex justify-between border-t border-line pt-3 text-xl font-semibold"><dt>Total</dt><dd>{formatAud(order.total_cents)}</dd></div>
      </dl>

      {order.invoice_pdf_url && (
        <p className="mt-6">
          <a href={order.invoice_pdf_url} className="btn-secondary" target="_blank" rel="noreferrer">Download tax invoice (PDF)</a>
        </p>
      )}
    </article>
  );
}
