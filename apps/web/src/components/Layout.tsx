import { useEffect } from "react";
import { Outlet, useLocation } from "react-router";
import { AgentBanner } from "./AgentBanner.js";
import { CartUiProvider } from "./CartDrawer.js";
import { Footer } from "./Footer.js";
import { Header } from "./Header.js";

/** A new page starts at the top, and keyboard focus moves to it so screen readers announce the change. */
function PageChange() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
    document.getElementById("main")?.focus({ preventScroll: true });
  }, [pathname]);
  return null;
}

export function Layout() {
  return (
    <CartUiProvider>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-paper focus:px-4 focus:py-2 focus:shadow-lg"
      >
        Skip to the content
      </a>
      {/* one sticky block, so the agent banner stays in view as the page scrolls */}
      <div className="sticky top-0 z-30">
        <AgentBanner />
        <Header />
      </div>
      <PageChange />
      <main id="main" tabIndex={-1} className="page min-h-[60vh] py-8 outline-none sm:py-12">
        <Outlet />
      </main>
      <Footer />
    </CartUiProvider>
  );
}

/** Sets the browser tab title for a page. */
export function useTitle(title: string): void {
  useEffect(() => {
    document.title = title ? `${title} · plantmeatree` : "plantmeatree: plant a native tree";
  }, [title]);
}
