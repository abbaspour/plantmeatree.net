import { Link } from "react-router";
import { ErrorNote, Loading, StatusBadge } from "../../components/ui.js";
import { channelLabel } from "../../lib/channels.js";
import { formatAud, formatDate, plural } from "../../lib/format.js";
import { useOrders } from "../../lib/queries.js";

export function OrdersTab() {
  const { data: orders, error, isLoading, refetch } = useOrders();

  if (isLoading) return <Loading label="Loading your orders" />;
  if (error) return <ErrorNote error={error} onRetry={() => void refetch()} />;

  if (!orders || orders.length === 0) {
    return (
      <div className="card p-10 text-center">
        <p className="text-lg">You haven't ordered a tree yet.</p>
        <Link to="/trees" className="btn-primary mt-5">Choose a tree</Link>
      </div>
    );
  }

  return (
    <ul className="space-y-4" aria-label="Your orders">
      {orders.map((o) => {
        const trees = (o.items ?? []).reduce((n, i) => n + i.quantity, 0);
        return (
          <li key={o.id} className="card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">
                <Link to={`/orders/${o.id}`} className="hover:underline">{o.id}</Link>
              </h2>
              <StatusBadge status={o.status} />
            </div>
            <p className="mt-1 text-sm text-muted">
              {formatDate(o.paid_at ?? o.created_at)} · {plural(trees, "tree")} · {formatAud(o.total_cents)}
              {o.channel !== "web" && <> · via {channelLabel(o.channel).toLowerCase()}</>}
            </p>
            <p className="mt-2 text-sm">{(o.items ?? []).map((i) => `${i.quantity} × ${i.product_name}`).join(", ")}</p>
          </li>
        );
      })}
    </ul>
  );
}
