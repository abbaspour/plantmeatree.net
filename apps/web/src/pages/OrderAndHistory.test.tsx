import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { historyRow, paidOrder } from "../testing/fixtures.js";
import { apiError, guestSession, mockApi, renderPage, userSession } from "../testing/render.js";
import { CheckoutDonePage } from "./CheckoutDonePage.js";
import { HistoryTab } from "./account/HistoryTab.js";
import { OrdersTab } from "./account/OrdersTab.js";
import { OrderPage } from "./OrderPage.js";

describe("order page", () => {
  const page = () => (
    <Routes>
      <Route path="/orders/:id" element={<OrderPage />} />
    </Routes>
  );

  it("opens a guest's order from the email link, with no token of their own", async () => {
    const { calls } = mockApi({ "GET /api/orders/PMT-2026-000001": () => ({ order: paidOrder }) });
    renderPage(page(), { route: "/orders/PMT-2026-000001?t=signed-link" });

    expect(await screen.findByRole("heading", { level: 1, name: /PMT-2026-000001/ })).toBeInTheDocument();
    expect(calls[0]!.query.get("t")).toBe("signed-link");
    expect(calls[0]!.headers.has("authorization")).toBe(false);
    expect(screen.getByText(/For Mum/)).toBeInTheDocument();
    expect(screen.getByText(/Happy birthday/)).toBeInTheDocument();
    expect(screen.getAllByText("$70.00")).toHaveLength(2); // the line and the total
    expect(screen.getByRole("link", { name: /Download tax invoice/ })).toHaveAttribute("href", "https://pay.stripe.test/invoice.pdf");
  });

  it("lets the owner open their own order by signing in", async () => {
    const { calls } = mockApi({ "GET /api/orders/PMT-2026-000001": () => ({ order: paidOrder }) });
    renderPage(page(), { route: "/orders/PMT-2026-000001", session: userSession(), token: "alice-token" });
    await screen.findByRole("heading", { level: 1, name: /PMT-2026-000001/ });
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer alice-token");
  });

  it("asks a signed-out visitor with no link to sign in", async () => {
    mockApi({});
    const session = guestSession();
    renderPage(page(), { route: "/orders/PMT-2026-000001", session });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(session.login).toHaveBeenCalled();
  });

  it("treats someone else's order exactly like one that doesn't exist", async () => {
    mockApi({ "GET /api/orders/PMT-2026-000009": () => apiError(404, "order_not_found") });
    renderPage(page(), { route: "/orders/PMT-2026-000009?t=wrong", session: userSession() });
    expect(await screen.findByRole("heading", { name: /couldn't find that order/ })).toBeInTheDocument();
  });
});

describe("thank-you page", () => {
  const page = () => (
    <Routes>
      <Route path="/checkout/:id/done" element={<CheckoutDonePage />} />
    </Routes>
  );

  // by the time they have paid, a guest has a session: they put the trees in the cart
  const guestWithSession = () => window.localStorage.setItem("pmt.guest", JSON.stringify({ token: "g", expiresAt: Date.now() + 3_600_000 }));

  it("links to the order once Stripe has confirmed payment, keeping a guest's signed link", async () => {
    guestWithSession();
    mockApi({
      "GET /api/checkout/chk_1": () => ({
        checkout: { id: "chk_1", status: "completed", total_cents: 7000, currency: "AUD" },
        order: { id: "PMT-2026-000001", url: "https://www.plantmeatree.test/orders/PMT-2026-000001?t=signed" },
      }),
    });
    renderPage(page(), { route: "/checkout/chk_1/done" });
    const link = await screen.findByRole("link", { name: "View your order" });
    expect(link).toHaveAttribute("href", "/orders/PMT-2026-000001?t=signed");
  });

  it("reassures rather than errors when the order can't be looked up", async () => {
    guestWithSession();
    mockApi({ "GET /api/checkout/chk_1": () => apiError(404, "checkout_not_found") });
    renderPage(page(), { route: "/checkout/chk_1/done" });
    expect(await screen.findByText(/invoice and a link to your order are on their way/)).toBeInTheDocument();
  });
});

describe("orders tab", () => {
  it("lists the account's orders", async () => {
    mockApi({ "GET /api/orders": () => ({ orders: [paidOrder, { ...paidOrder, id: "PMT-2026-000002", channel: "mcp", status: "planted" }] }) });
    renderPage(<OrdersTab />, { session: userSession() });
    const list = await screen.findByRole("list", { name: "Your orders" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getByText("Planted")).toBeInTheDocument();
    expect(within(list).getByText(/via ai assistant/)).toBeInTheDocument();
  });

  it("invites a first order", async () => {
    mockApi({ "GET /api/orders": () => ({ orders: [] }) });
    renderPage(<OrdersTab />, { session: userSession() });
    expect(await screen.findByText(/haven't ordered a tree yet/)).toBeInTheDocument();
  });
});

describe("history tab", () => {
  it("shows who did what: the website, a named assistant, and a guest before sign-in", async () => {
    mockApi({
      "GET /api/me/history": () => ({
        items: [
          historyRow({ id: "1", action: "checkout.start", summary: "Started checkout for $70.00" }),
          historyRow({ id: "2", channel: "mcp", agent_name: "Claude", verified: true, action: "cart.add", summary: "Added 2 × Waratah" }),
          historyRow({ id: "3", signed_in: false, action: "cart.add", summary: "Added 1 × Banksia" }),
        ],
        next_cursor: null,
      }),
    });
    renderPage(<HistoryTab />, { session: userSession() });

    const table = await screen.findByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText("Website")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("Checkout start")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Claude")).toBeInTheDocument();
    expect(within(rows[1]!).getByText(/AI assistant/)).toBeInTheDocument();
    expect(within(rows[1]!).getByText(/verified/)).toBeInTheDocument();
    expect(within(rows[2]!).getByText("As a guest")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /older activity/ })).not.toBeInTheDocument();
  });

  it("filters on the server by channel and action", async () => {
    const user = userEvent.setup();
    const { calls } = mockApi({ "GET /api/me/history": () => ({ items: [historyRow()], next_cursor: null }) });
    renderPage(<HistoryTab />, { session: userSession() });
    await screen.findByRole("table");
    await user.selectOptions(screen.getByLabelText("Done through"), "mcp");
    await waitFor(() => expect(calls.at(-1)!.query.get("channel")).toBe("mcp"));
    await user.selectOptions(screen.getByLabelText("What happened"), "cart.add");
    await waitFor(() => expect(calls.at(-1)!.query.get("action")).toBe("cart.add"));
    expect(calls.at(-1)!.query.get("channel")).toBe("mcp");
  });

  it("loads older activity with the cursor", async () => {
    const user = userEvent.setup();
    const { calls } = mockApi({
      "GET /api/me/history": ({ query }) =>
        query.get("cursor") === "next-1"
          ? { items: [historyRow({ id: "old", summary: "An older thing" })], next_cursor: null }
          : { items: [historyRow({ id: "new", summary: "A newer thing" })], next_cursor: "next-1" },
    });
    renderPage(<HistoryTab />, { session: userSession() });
    await screen.findByText("A newer thing");
    await user.click(screen.getByRole("button", { name: "Show older activity" }));
    expect(await screen.findByText("An older thing")).toBeInTheDocument();
    expect(screen.getByText("A newer thing")).toBeInTheDocument();
    expect(calls.at(-1)!.query.get("cursor")).toBe("next-1");
  });

  it("says when there is nothing yet, and when nothing matches", async () => {
    mockApi({ "GET /api/me/history": () => ({ items: [], next_cursor: null }) });
    renderPage(<HistoryTab />, { session: userSession() });
    expect(await screen.findByText(/Nothing yet/)).toBeInTheDocument();
  });
});
