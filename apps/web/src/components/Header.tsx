import { useState } from "react";
import { Link, NavLink } from "react-router";
import { displayName, useSession } from "../auth/session.js";
import { useCart } from "../lib/queries.js";
import { useCartUi } from "./CartDrawer.js";
import { Logo } from "./Logo.js";

const nav = [
  { to: "/trees", label: "Trees" },
  { to: "/agents", label: "Use your AI assistant" },
  { to: "/about", label: "About" },
];

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-3 py-2 text-base font-medium hover:bg-leaf-50 ${isActive ? "text-leaf-700 underline underline-offset-8 decoration-2" : "text-ink"}`;

export function Header() {
  const session = useSession();
  const { data: cart } = useCart();
  const cartUi = useCartUi();
  const [menu, setMenu] = useState(false);
  const count = (cart?.items ?? []).reduce((n, i) => n + i.quantity, 0);
  // The link to the account page is the person's own name (or email), not "My account"
  const who = displayName(session.user);
  const accountLabel = who ? `My account (${who})` : "My account";

  return (
    <header className="border-b border-line bg-cream/95 backdrop-blur">
      <div className="page flex h-16 items-center gap-3">
        <Link to="/" aria-label="Plant Me a Tree, home" className="mr-2">
          <Logo />
        </Link>

        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {nav.map((n) => (
            <NavLink key={n.to} to={n.to} className={linkClass}>
              {n.label}
            </NavLink>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-1">
          <button type="button" className="btn-quiet relative" onClick={cartUi.open} aria-label={`Cart, ${count} ${count === 1 ? "tree" : "trees"}`}>
            <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h8.6a1 1 0 0 0 1-.8L20 8H6.2" />
              <circle cx="9.5" cy="20" r="1.2" />
              <circle cx="17" cy="20" r="1.2" />
            </svg>
            {count > 0 && (
              <span aria-hidden className="absolute -right-0.5 -top-0.5 grid min-w-5 place-items-center rounded-full bg-waratah px-1 text-xs font-bold text-white">
                {count}
              </span>
            )}
          </button>

          <div className="hidden items-center gap-1 md:flex">
            {session.status === "user" || session.agent ? (
              <>
                {session.status === "user" && (
                  <NavLink to="/account" className={(s) => `${linkClass(s)} max-w-[16rem] truncate`} aria-label={accountLabel} title={who ? "My account" : undefined}>
                    {who ?? "My account"}
                  </NavLink>
                )}
                <button type="button" className="btn-quiet" onClick={session.logout}>
                  Sign out
                </button>
              </>
            ) : (
              <button type="button" className="btn-primary" onClick={() => void session.login()} disabled={session.status === "loading"}>
                Sign in
              </button>
            )}
          </div>

          <button
            type="button"
            className="btn-quiet md:hidden"
            aria-expanded={menu}
            aria-controls="mobile-menu"
            aria-label={menu ? "Close menu" : "Open menu"}
            onClick={() => setMenu((m) => !m)}
          >
            {menu ? "✕" : "☰"}
          </button>
        </div>
      </div>

      {menu && (
        <nav id="mobile-menu" aria-label="Main" className="border-t border-line bg-cream md:hidden">
          <ul className="page flex flex-col py-2">
            {nav.map((n) => (
              <li key={n.to}>
                <NavLink to={n.to} className={(s) => `${linkClass(s)} block`} onClick={() => setMenu(false)}>
                  {n.label}
                </NavLink>
              </li>
            ))}
            <li>
              {session.status === "user" || session.agent ? (
                <>
                  {session.status === "user" && (
                    <NavLink to="/account" className={(s) => `${linkClass(s)} block truncate`} aria-label={accountLabel} onClick={() => setMenu(false)}>
                      {who ?? "My account"}
                    </NavLink>
                  )}
                  <button type="button" className="w-full rounded-md px-3 py-2 text-left text-base font-medium hover:bg-leaf-50" onClick={session.logout}>
                    Sign out
                  </button>
                </>
              ) : (
                <button type="button" className="w-full rounded-md px-3 py-2 text-left text-base font-semibold text-leaf-700 hover:bg-leaf-50" onClick={() => void session.login()}>
                  Sign in
                </button>
              )}
            </li>
          </ul>
        </nav>
      )}
    </header>
  );
}
