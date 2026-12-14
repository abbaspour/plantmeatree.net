import type { Host } from "../shared/host.js";
import type { CheckoutData } from "../shared/types.js";
import { PayPanel } from "./Pay.js";

export function CheckoutView({ host, data }: { host: Host; data: CheckoutData }) {
  return (
    <div className="stack">
      <h2>Ready to pay {data.cart.total}</h2>
      <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {data.cart.items.map((i) => (
          <li key={i.item_id} className="row spread" style={{ padding: "4px 0" }}>
            <span>
              {i.quantity} × {i.name}
              {i.recipient_name ? <span className="muted"> for {i.recipient_name}</span> : null}
            </span>
            <span>{i.line_total}</span>
          </li>
        ))}
      </ul>
      <p className="muted" style={{ margin: 0 }}>Includes {data.cart.gst} GST.</p>
      <PayPanel host={host} checkoutId={data.checkout_id} url={data.payment_url} total={data.cart.total} cartToken={data.cart_token} />
    </div>
  );
}
