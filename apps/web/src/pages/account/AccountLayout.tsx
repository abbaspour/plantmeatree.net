import { SCOPES } from "@plantmeatree/shared";
import { NavLink, Outlet, useLocation } from "react-router";
import { RequireAuth } from "../../auth/RequireAuth.js";
import { can, type Session, useSession } from "../../auth/session.js";
import { NotForAgent } from "../../components/AgentBanner.js";
import { useTitle } from "../../components/Layout.js";
import { PageHeading } from "../../components/ui.js";

interface Tab {
  to: string;
  label: string;
  end: boolean;
  /** shown only if the visitor may do this; an acting agent may do what its scopes allow */
  allowed: (s: Session) => boolean;
  what?: string;
}

const tabs: Tab[] = [
  { to: "/account", label: "Profile", end: true, allowed: () => true },
  { to: "/account/orders", label: "Orders", end: false, allowed: (s) => can(s, SCOPES.ordersRead), what: "see your orders" },
  { to: "/account/history", label: "History", end: false, allowed: (s) => can(s, SCOPES.historyRead), what: "see your history" },
  // an agent never manages the person's sign-in methods, whatever its scopes
  { to: "/account/security", label: "Security", end: false, allowed: (s) => !s.agent, what: "change how you sign in" },
];

export function AccountLayout() {
  useTitle("My account");
  const session = useSession();
  const { pathname } = useLocation();
  const path = pathname.replace(/\/$/, "");
  const current = tabs.find((t) => (t.end ? path === t.to : path === t.to || path.startsWith(`${t.to}/`)));
  return (
    <RequireAuth>
      <PageHeading title="My account" />
      <nav aria-label="Account sections" className="mb-8 border-b border-line">
        <ul className="-mb-px flex flex-wrap gap-1">
          {tabs
            .filter((t) => t.allowed(session))
            .map((t) => (
              <li key={t.to}>
                <NavLink
                  to={t.to}
                  end={t.end}
                  className={({ isActive }) =>
                    `block border-b-2 px-4 py-3 text-base font-semibold ${isActive ? "border-leaf-700 text-leaf-700" : "border-transparent text-muted hover:text-ink"}`
                  }
                >
                  {t.label}
                </NavLink>
              </li>
            ))}
        </ul>
      </nav>
      {current && !current.allowed(session) ? <NotForAgent what={current.what ?? "do that"} /> : <Outlet />}
    </RequireAuth>
  );
}
