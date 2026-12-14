import { useState } from "react";
import { callTool, tellModel, type Host } from "../shared/host.js";
import { Notice } from "../shared/ui.js";

interface PaymentCheck {
  paid: boolean;
  order_id?: string;
  order_url?: string;
  status?: string;
}

/**
 * Paying happens on Stripe's page, in the person's own browser: this page only opens it. After they've paid, they
 * can ask here whether it went through.
 */
export function PayPanel({ host, checkoutId, url, total, cartToken }: { host: Host; checkoutId: string; url: string; total: string; cartToken: string | null }) {
  const [opening, setOpening] = useState(false);
  const [linkRefused, setLinkRefused] = useState(false);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<PaymentCheck | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const open = async () => {
    setOpening(true);
    try {
      const r = await host.openLink({ url });
      // some hosts won't open links: show the address so the person can
      setLinkRefused(Boolean(r.isError));
    } catch {
      setLinkRefused(true);
    }
    setOpening(false);
  };

  const check = async () => {
    setChecking(true);
    setProblem(null);
    const r = await callTool<PaymentCheck>(host, "check_payment", { checkout_id: checkoutId, ...(cartToken ? { cart_token: cartToken } : {}) });
    setChecking(false);
    if (!r.ok) return setProblem(r.message);
    setResult(r.data);
    void tellModel(host, r.text);
  };

  if (result?.paid) {
    return (
      <div className="stack">
        <Notice>Paid. Thank you! A tax invoice is on its way by email. Order {result.order_id}.</Notice>
        {result.order_url && (
          <div className="row">
            <button type="button" className="btn" onClick={() => void host.openLink({ url: result.order_url! })}>
              Open the order page
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="row">
        <button type="button" className="btn primary" disabled={opening} onClick={() => void open()}>
          Pay {total} securely with Stripe
        </button>
        <button type="button" className="btn" disabled={checking} onClick={() => void check()}>
          {checking ? "Checking…" : "I've paid"}
        </button>
      </div>
      <p className="muted" style={{ margin: 0 }}>
        This is a test store: use the card 4242 4242 4242 4242, any future date and any three digits. Nothing is charged.
      </p>
      {linkRefused && (
        <Notice>
          Your chat app didn't open the link. Open this address in your browser: <a href={url}>{url}</a>
        </Notice>
      )}
      {result && !result.paid && <Notice>Not paid yet. Finish on the payment page, then try again.</Notice>}
      {problem && <Notice problem>{problem}</Notice>}
    </div>
  );
}
