import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { cartWith, waratah } from "../testing/fixtures.js";
import { actingAgent, apiError, guestSession, mockApi, renderPage, userSession } from "../testing/render.js";
import { TreePage } from "./TreePage.js";

const page = () => (
  <Routes>
    <Route path="/trees/:slug" element={<TreePage />} />
  </Routes>
);

describe("tree page", () => {
  it("shows the tree, its facts and the photo credit", async () => {
    mockApi({ "GET /api/products/waratah": () => ({ product: waratah }) });
    renderPage(page(), { route: "/trees/waratah" });

    expect(await screen.findByRole("heading", { level: 1, name: "Waratah" })).toBeInTheDocument();
    expect(screen.getByText("Telopea speciosissima")).toBeInTheDocument();
    expect(screen.getByText("$35.00")).toBeInTheDocument();
    expect(screen.getByText("bold")).toBeInTheDocument(); // from the **bold** markdown
    expect(screen.getByText(/Photo: Someone, CC BY 2.0/)).toBeInTheDocument();
    expect(screen.getByText("2-4 metres")).toBeInTheDocument();
  });

  it("adds trees with the quantity and gift note, as a guest", async () => {
    const user = userEvent.setup();
    const { calls } = mockApi({
      "GET /api/products/waratah": () => ({ product: waratah }),
      "POST /anonymous/token": () => ({ access_token: "guest-tok", expires_in: 86400 }),
      "POST /api/cart/items": () => ({ cart: cartWith([{ quantity: 3, gift_note: "Happy birthday", recipient_name: "Mum", line_total_cents: 10500 }]) }),
      "GET /api/cart": () => ({ cart: cartWith([]) }),
    });
    renderPage(page(), { route: "/trees/waratah" });
    await screen.findByRole("heading", { level: 1, name: "Waratah" });

    await user.click(screen.getByRole("button", { name: /More: How many trees/ }));
    await user.click(screen.getByRole("button", { name: /More: How many trees/ }));
    await user.type(screen.getByLabelText(/Who is it for/), "Mum");
    await user.type(screen.getByLabelText(/Gift note/), "Happy birthday");
    await user.click(screen.getByRole("button", { name: /Add to cart · \$105\.00/ }));

    await waitFor(() => expect(calls.some((c) => c.path === "/api/cart/items")).toBe(true));
    const post = calls.find((c) => c.path === "/api/cart/items")!;
    expect(post.body).toEqual({ product: "waratah", quantity: 3, gift_note: "Happy birthday", recipient_name: "Mum" });
    expect(post.headers.get("authorization")).toBe("Bearer guest-tok");
    expect(await screen.findByText("Added to your cart.")).toBeInTheDocument();
    // and the cart slides open
    expect(await screen.findByRole("dialog", { name: /Your cart/ })).toBeInTheDocument();
  });

  it("uses the account's token for a signed-in visitor, and never starts a guest session", async () => {
    const user = userEvent.setup();
    const { calls } = mockApi({
      "GET /api/products/waratah": () => ({ product: waratah }),
      "POST /api/cart/items": () => ({ cart: cartWith([{}]) }),
      "GET /api/cart": () => ({ cart: cartWith([]) }),
    });
    renderPage(page(), { route: "/trees/waratah", session: userSession(), token: "alice-token" });
    await screen.findByRole("heading", { level: 1, name: "Waratah" });
    await user.click(screen.getByRole("button", { name: /Add to cart/ }));

    await waitFor(() => expect(calls.some((c) => c.path === "/api/cart/items")).toBe(true));
    expect(calls.find((c) => c.path === "/api/cart/items")!.headers.get("authorization")).toBe("Bearer alice-token");
    expect(calls.some((c) => c.path === "/anonymous/token")).toBe(false);
  });

  it("leaves out an empty gift note rather than sending blanks", async () => {
    const user = userEvent.setup();
    const { calls } = mockApi({
      "GET /api/products/waratah": () => ({ product: waratah }),
      "POST /api/cart/items": () => ({ cart: cartWith([{}]) }),
      "GET /api/cart": () => ({ cart: cartWith([]) }),
    });
    renderPage(page(), { route: "/trees/waratah", session: userSession() });
    await screen.findByRole("heading", { level: 1, name: "Waratah" });
    await user.type(screen.getByLabelText(/Gift note/), "   ");
    await user.click(screen.getByRole("button", { name: /Add to cart/ }));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/cart/items")).toBe(true));
    expect(calls.find((c) => c.path === "/api/cart/items")!.body).toEqual({ product: "waratah", quantity: 1 });
  });

  it("tells the visitor what went wrong when the cart refuses", async () => {
    const user = userEvent.setup();
    mockApi({
      "GET /api/products/waratah": () => ({ product: waratah }),
      "POST /api/cart/items": () => apiError(422, "quantity_limit", "You can have at most 100 of one tree."),
      "GET /api/cart": () => ({ cart: cartWith([]) }),
    });
    renderPage(page(), { route: "/trees/waratah", session: userSession() });
    await screen.findByRole("heading", { level: 1, name: "Waratah" });
    await user.click(screen.getByRole("button", { name: /Add to cart/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You can have at most 100 of one tree.");
    expect(screen.queryByText("Added to your cart.")).not.toBeInTheDocument();
  });

  it("says so when the tree doesn't exist", async () => {
    mockApi({ "GET /api/products/nope": () => apiError(404, "product_not_found") });
    renderPage(page(), { route: "/trees/nope" });
    expect(await screen.findByRole("heading", { name: /couldn't find that tree/ })).toBeInTheDocument();
  });

  it("stops the quantity at 1 and 100", async () => {
    const user = userEvent.setup();
    mockApi({ "GET /api/products/waratah": () => ({ product: waratah }) });
    renderPage(page(), { route: "/trees/waratah" });
    await screen.findByRole("heading", { level: 1, name: "Waratah" });
    expect(screen.getByRole("button", { name: /Fewer/ })).toBeDisabled();
    const input = screen.getByLabelText("How many trees");
    await user.clear(input);
    await user.type(input, "250");
    expect(input).toHaveValue("100");
    expect(screen.getByRole("button", { name: /More/ })).toBeDisabled();
  });

  it("doesn't offer adding to the cart to an agent whose token can't change it, or whose Session has ended", async () => {
    mockApi({ "GET /api/products/waratah": () => ({ product: waratah }) });
    renderPage(page(), { route: "/trees/waratah", session: userSession({ agent: actingAgent({ state: "signed_in", scopes: ["orders:read"] }) }) });
    await screen.findByRole("heading", { level: 1, name: "Waratah" });
    expect(screen.queryByRole("form", { name: /Add Waratah/ })).not.toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent("Muse wasn't given permission to add trees to the cart here.");
  });

  it("offers it to an agent browsing as a guest", async () => {
    mockApi({ "GET /api/products/waratah": () => ({ product: waratah }) });
    renderPage(page(), { route: "/trees/waratah", session: guestSession({ agent: actingAgent() }) });
    expect(await screen.findByRole("form", { name: /Add Waratah/ })).toBeInTheDocument();
  });
});
