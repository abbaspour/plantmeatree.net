import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { cartWith } from "../testing/fixtures.js";
import { apiError, mockApi, renderPage, userSession } from "../testing/render.js";
import { CartPage } from "./CartPage.js";
import { CheckoutPage } from "./CheckoutPage.js";

describe("cart page", () => {
  it("shows an empty cart without calling the API, so browsing never starts a guest session", async () => {
    const { calls } = mockApi({});
    renderPage(<CartPage />, { route: "/cart" });
    expect((await screen.findAllByText("Your cart is empty.")).length).toBeGreaterThan(0);
    expect(calls).toHaveLength(0);
  });

  it("lists lines with their gift notes, and the GST that is already in the price", async () => {
    mockApi({
      "GET /api/cart": () => ({
        cart: cartWith([
          { name: "Waratah", quantity: 2, line_total_cents: 7000, gift_note: "Happy birthday", recipient_name: "Mum" },
          { name: "Coast Banksia", slug: "coast-banksia", quantity: 1, unit_price_cents: 2200, line_total_cents: 2200 },
        ]),
      }),
    });
    renderPage(<CartPage />, { route: "/cart", session: userSession() });

    const list = await screen.findByRole("list", { name: "Trees in your cart" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getByText(/For Mum/)).toBeInTheDocument();
    expect(within(list).getByText(/Happy birthday/)).toBeInTheDocument();
    const summary = screen.getByRole("complementary", { name: "Order summary" });
    expect(within(summary).getByText("$92.00")).toBeInTheDocument(); // total
    expect(within(summary).getByText("$8.36")).toBeInTheDocument(); // GST = 1/11
  });

  it("changes a quantity and shows the server's new totals", async () => {
    const user = userEvent.setup();
    const { calls } = mockApi({
      "GET /api/cart": () => ({ cart: cartWith([{ quantity: 1 }]) }),
      "PATCH /api/cart/items/itm_0": () => ({ cart: cartWith([{ quantity: 2, line_total_cents: 7000 }]) }),
    });
    renderPage(<CartPage />, { route: "/cart", session: userSession() });
    await screen.findByRole("list", { name: "Trees in your cart" });
    await user.click(screen.getByRole("button", { name: /More: Quantity of Waratah/ }));

    const patch = await waitFor(() => calls.find((c) => c.method === "PATCH")!);
    expect(patch.body).toEqual({ quantity: 2 });
    expect(await screen.findAllByText("$70.00")).not.toHaveLength(0);
  });

  it("edits a gift note, and clears it by sending null", async () => {
    const user = userEvent.setup();
    const { calls } = mockApi({
      "GET /api/cart": () => ({ cart: cartWith([{ gift_note: "old note", recipient_name: "Mum" }]) }),
      "PATCH /api/cart/items/itm_0": () => ({ cart: cartWith([{}]) }),
    });
    renderPage(<CartPage />, { route: "/cart", session: userSession() });
    await user.click(await screen.findByRole("button", { name: /Edit note/ }));
    await user.clear(screen.getByLabelText("Gift note"));
    await user.clear(screen.getByLabelText("Who is it for?"));
    await user.click(screen.getByRole("button", { name: "Save note" }));
    const patch = await waitFor(() => calls.find((c) => c.method === "PATCH")!);
    expect(patch.body).toEqual({ gift_note: null, recipient_name: null });
  });

  it("removes a line", async () => {
    const user = userEvent.setup();
    const { calls } = mockApi({
      "GET /api/cart": () => ({ cart: cartWith([{}]) }),
      "DELETE /api/cart/items/itm_0": () => ({ cart: cartWith([]) }),
    });
    renderPage(<CartPage />, { route: "/cart", session: userSession() });
    await user.click(await screen.findByRole("button", { name: /Remove/ }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
    // shown on the page and, hidden, in the closed cart drawer
    expect((await screen.findAllByText("Your cart is empty.")).length).toBeGreaterThan(0);
  });
});

describe("checkout page", () => {
  const page = () => (
    <Routes>
      <Route path="/checkout" element={<CheckoutPage />} />
    </Routes>
  );
  const assign = vi.fn();
  const stubLocation = () => vi.stubGlobal("location", { ...window.location, assign, origin: "http://localhost" });

  it("starts Stripe Checkout and sends the browser there", async () => {
    stubLocation();
    const user = userEvent.setup();
    const { calls } = mockApi({
      "GET /api/cart": () => ({ cart: cartWith([{}]) }),
      "POST /api/checkout": () => ({ checkout: { id: "chk_1", status: "incomplete", total_cents: 3500, currency: "AUD", expires_at: "" }, url: "https://checkout.stripe.test/c/pay/cs_test_1" }),
    });
    renderPage(page(), { route: "/checkout", session: userSession() });
    await screen.findByRole("button", { name: /Pay \$35\.00 securely with Stripe/ });

    // the signed-in person's details are already filled in
    expect(screen.getByLabelText("Email")).toHaveValue("alice@example.com");
    await user.click(screen.getByRole("button", { name: /Pay \$35\.00/ }));

    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.stripe.test/c/pay/cs_test_1"));
    expect(calls.find((c) => c.path === "/api/checkout")!.body).toEqual({ buyer: { name: "Alice Example", email: "alice@example.com" } });
  });

  it("works for a guest with no details at all", async () => {
    stubLocation();
    const user = userEvent.setup();
    const { calls } = mockApi({
      "GET /api/cart": () => ({ cart: cartWith([{}]) }),
      "POST /anonymous/token": () => ({ access_token: "g", expires_in: 86400 }),
      "POST /api/checkout": () => ({ checkout: { id: "chk_1", status: "incomplete", total_cents: 3500, currency: "AUD", expires_at: "" }, url: "https://checkout.stripe.test/x" }),
    });
    // a guest who already has a session (they added the tree)
    window.localStorage.setItem("pmt.guest", JSON.stringify({ token: "g", expiresAt: Date.now() + 3_600_000 }));
    renderPage(page(), { route: "/checkout" });
    await user.click(await screen.findByRole("button", { name: /Pay \$35\.00/ }));
    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(calls.find((c) => c.path === "/api/checkout")!.body).toEqual({ buyer: {} });
  });

  it("explains a payment-provider failure and lets them try again", async () => {
    const user = userEvent.setup();
    mockApi({
      "GET /api/cart": () => ({ cart: cartWith([{}]) }),
      "POST /api/checkout": () => apiError(502, "payment_provider_error", "we could not reach the payment provider"),
    });
    renderPage(page(), { route: "/checkout", session: userSession() });
    await user.click(await screen.findByRole("button", { name: /Pay \$35\.00/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't reach the payment provider/);
    expect(screen.getByRole("button", { name: /Pay \$35\.00/ })).toBeEnabled();
  });

  it("has nothing to check out when the cart is empty", async () => {
    mockApi({ "GET /api/cart": () => ({ cart: cartWith([]) }) });
    renderPage(page(), { route: "/checkout", session: userSession() });
    expect(await screen.findByText(/nothing to check out/)).toBeInTheDocument();
  });

  it("tells the test-mode card to use", async () => {
    mockApi({ "GET /api/cart": () => ({ cart: cartWith([{}]) }) });
    renderPage(page(), { route: "/checkout", session: userSession() });
    expect(await screen.findByText("4242 4242 4242 4242")).toBeInTheDocument();
  });
});
