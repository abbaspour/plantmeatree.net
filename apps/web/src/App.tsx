import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router";
import { Layout } from "./components/Layout.js";
import { Loading } from "./components/ui.js";
import { AboutPage } from "./pages/AboutPage.js";
import { AccountLayout } from "./pages/account/AccountLayout.js";
import { HistoryTab } from "./pages/account/HistoryTab.js";
import { OrdersTab } from "./pages/account/OrdersTab.js";
import { ProfileTab } from "./pages/account/ProfileTab.js";
import { AgentsPage } from "./pages/AgentsPage.js";
import { AuthCallbackPage } from "./pages/AuthCallbackPage.js";
import { CartPage } from "./pages/CartPage.js";
import { CheckoutDonePage } from "./pages/CheckoutDonePage.js";
import { CheckoutPage } from "./pages/CheckoutPage.js";
import { HomePage } from "./pages/HomePage.js";
import { LoginPage } from "./pages/LoginPage.js";
import { NotFoundPage } from "./pages/NotFoundPage.js";
import { OrderPage } from "./pages/OrderPage.js";
import { ReturnsPage } from "./pages/ReturnsPage.js";
import { TreePage } from "./pages/TreePage.js";
import { TreesPage } from "./pages/TreesPage.js";

// Auth0's Universal Components are large and only the Security tab uses them
const SecurityTab = lazy(() => import("./pages/account/SecurityTab.js").then((m) => ({ default: m.SecurityTab })));

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="trees" element={<TreesPage />} />
        <Route path="trees/:slug" element={<TreePage />} />
        <Route path="cart" element={<CartPage />} />
        <Route path="checkout" element={<CheckoutPage />} />
        <Route path="checkout/:id/done" element={<CheckoutDonePage />} />
        <Route path="orders/:id" element={<OrderPage />} />
        <Route path="account" element={<AccountLayout />}>
          <Route index element={<ProfileTab />} />
          <Route path="orders" element={<OrdersTab />} />
          <Route path="history" element={<HistoryTab />} />
          <Route
            path="security"
            element={
              <Suspense fallback={<Loading label="Loading security settings" />}>
                <SecurityTab />
              </Suspense>
            }
          />
        </Route>
        <Route path="agents" element={<AgentsPage />} />
        <Route path="about" element={<AboutPage />} />
        <Route path="returns" element={<ReturnsPage />} />
        <Route path="login" element={<LoginPage />} />
        <Route path="auth/callback" element={<AuthCallbackPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
