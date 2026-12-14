import { Link } from "react-router";
import { Logo } from "./Logo.js";

export function Footer() {
  return (
    <footer className="mt-20 border-t border-line bg-leaf-800 text-leaf-50">
      <div className="page grid gap-8 py-10 sm:grid-cols-3">
        <div>
          <Logo className="!text-white" />
          <p className="mt-3 max-w-xs text-sm text-leaf-100">
            Native Australian trees, planted for you or as a gift. Prices include GST.
          </p>
        </div>
        <nav aria-label="Footer" className="text-sm">
          <h2 className="mb-2 font-sans text-sm font-semibold uppercase tracking-wide text-leaf-100">Explore</h2>
          <ul className="space-y-1.5">
            <li><Link className="underline underline-offset-2 hover:text-white" to="/trees">All trees</Link></li>
            <li><Link className="underline underline-offset-2 hover:text-white" to="/agents">Use your AI assistant</Link></li>
            <li><Link className="underline underline-offset-2 hover:text-white" to="/about">About</Link></li>
            <li><Link className="underline underline-offset-2 hover:text-white" to="/returns">Returns and refunds</Link></li>
            <li><Link className="underline underline-offset-2 hover:text-white" to="/account">My account</Link></li>
          </ul>
        </nav>
        <div className="text-sm text-leaf-100">
          <h2 className="mb-2 font-sans text-sm font-semibold uppercase tracking-wide text-leaf-100">This is a demo</h2>
          <p>
            An open-source example store. Payments run in Stripe's test mode, so no card is ever charged and no tree is really planted.
          </p>
        </div>
      </div>
    </footer>
  );
}
