import { screen } from "@testing-library/react";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { actingAgent, renderPage, userSession } from "../../testing/render.js";
import { AccountLayout } from "./AccountLayout.js";

const page = () => (
  <Routes>
    <Route path="/account" element={<AccountLayout />}>
      <Route index element={<p>profile</p>} />
      <Route path="orders" element={<p>orders</p>} />
      <Route path="history" element={<p>history</p>} />
      <Route path="security" element={<p>security</p>} />
    </Route>
  </Routes>
);

const tabNames = () => screen.getAllByRole("link").map((l) => l.textContent);

describe("account tabs", () => {
  it("shows every tab to a person", () => {
    renderPage(page(), { route: "/account", session: userSession() });
    expect(tabNames()).toEqual(["Profile", "Orders", "History", "Security"]);
  });

  it("shows an agent only what its scopes allow, and never Security", () => {
    renderPage(page(), { route: "/account", session: userSession({ agent: actingAgent({ state: "signed_in", scopes: ["cart:write", "orders:read"] }) }) });
    expect(tabNames()).toEqual(["Profile", "Orders"]);
    expect(screen.getByText("profile")).toBeInTheDocument();
  });

  it("explains instead of showing a tab the agent may not open by its address", () => {
    renderPage(page(), { route: "/account/history", session: userSession({ agent: actingAgent({ state: "signed_in", scopes: ["cart:write"] }) }) });
    expect(screen.queryByText("history")).not.toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent("Muse wasn't given permission to see your history here.");
    renderPage(page(), { route: "/account/security", session: userSession({ agent: actingAgent({ state: "signed_in", scopes: null }) }) });
    expect(screen.queryByText("security")).not.toBeInTheDocument();
  });
});
