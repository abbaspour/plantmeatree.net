import { useState } from "react";
import type { Host } from "../shared/host.js";
import { plural } from "../shared/format.js";
import type { Order, OrdersData } from "../shared/types.js";

const STATUS: Record<string, string> = {
  pending_payment: "Awaiting payment",
  paid: "Paid",
  scheduled: "Planting scheduled",
  planted: "Planted",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

export function OrdersView({ host, data }: { host: Host; data: OrdersData }) {
  // a single order (from get_order) opens straight away
  const [open, setOpen] = useState<string | null>(data.orders.length === 1 ? (data.orders[0]?.id ?? null) : null);
  if (data.orders.length === 0) return <p className="muted">No orders yet.</p>;

  return (
    <div className="stack">
      <h2>{data.orders.length === 1 ? `Order ${data.orders[0]!.id}` : "Your orders"}</h2>
      <ul style={{ listStyle: "none", padding: 0, margin: 0 }} className="stack">
        {data.orders.map((o) => (
          <li key={o.id} className="card">
            <div className="body">
              <div className="row spread">
                <button type="button" className="btn" aria-expanded={open === o.id} onClick={() => setOpen(open === o.id ? null : o.id)}>
                  {o.id}
                </button>
                <span className="badge">{STATUS[o.status] ?? o.status}</span>
              </div>
              <span className="muted">
                {plural(o.items.reduce((n, i) => n + i.quantity, 0), "tree")} · {o.total}
              </span>
              {open === o.id && <Detail host={host} order={o} />}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Detail({ host, order: o }: { host: Host; order: Order }) {
  return (
    <div className="stack">
      <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {o.items.map((i, n) => (
          <li key={n} style={{ padding: "4px 0" }}>
            <strong>{i.quantity} × {i.name}</strong> <span className="latin">{i.botanical_name}</span>
            {(i.recipient_name || i.gift_note) && (
              <div className="notice" style={{ fontSize: "0.85rem" }}>
                {i.recipient_name && <strong>For {i.recipient_name}. </strong>}
                {i.gift_note && <em>“{i.gift_note}”</em>}
              </div>
            )}
          </li>
        ))}
      </ul>
      <span className="muted">Includes {o.gst} GST.</span>
      <div className="row">
        <button type="button" className="btn" onClick={() => void host.openLink({ url: o.url })}>
          Open order page
        </button>
        {o.invoice_pdf_url && (
          <button type="button" className="btn" onClick={() => void host.openLink({ url: o.invoice_pdf_url! })}>
            Tax invoice (PDF)
          </button>
        )}
      </div>
    </div>
  );
}
