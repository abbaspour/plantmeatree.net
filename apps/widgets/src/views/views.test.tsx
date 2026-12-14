import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { callTool } from "../shared/host.js";
import type { Cart, CartLine, Order, Tree, TreeDetail } from "../shared/types.js";
import { fakeHost, no, ok } from "../testing/host.js";
import { CartView } from "./Cart.js";
import { CatalogView } from "./Catalog.js";
import { CheckoutView } from "./Checkout.js";
import { OrdersView } from "./Orders.js";
import { PayPanel } from "./Pay.js";
import { ProductView } from "./Product.js";
import { StoreView } from "./Store.js";

const tree = (over: Partial<Tree> = {}): Tree => ({
  id: "prd_waratah",
  slug: "waratah",
  name: "Waratah",
  botanical_name: "Telopea speciosissima",
  short_description: "The crimson emblem of New South Wales.",
  price_cents: 3500,
  price: "$35.00",
  image_url: "https://www.plantmeatree.test/images/trees/waratah.jpg",
  image_alt: "A crimson Waratah",
  url: "https://www.plantmeatree.test/trees/waratah",
  ...over,
});

const detail: TreeDetail = {
  ...tree(),
  description: "A **bold** flower.\n\nGrows on sandstone. <script>alert(1)</script>",
  attributes: { mature_height_m: "2-4", flowering: "September to November", sun: "morning sun" },
  image_credit: "Photo: Someone, CC BY 2.0, via Wikimedia Commons",
};

const line = (over: Partial<CartLine> = {}): CartLine => ({
  item_id: "itm_1",
  slug: "waratah",
  name: "Waratah",
  quantity: 2,
  unit_price: "$35.00",
  line_total_cents: 7000,
  line_total: "$70.00",
  image_url: null,
  gift_note: null,
  recipient_name: null,
  ...over,
});

const cartOf = (lines: CartLine[]): Cart => ({
  id: lines.length ? "crt_1" : null,
  items: lines,
  tree_count: lines.reduce((n, l) => n + l.quantity, 0),
  subtotal: "$63.64",
  gst: "$6.36",
  total_cents: lines.reduce((n, l) => n + l.line_total_cents, 0),
  total: "$70.00",
  currency: "AUD",
});

const cartAnswer = (lines: CartLine[], token: string | null = "mcg_tok.1.sig") => ok("Added.\nCart: ...", { cart: cartOf(lines), cart_token: token });

describe("catalog", () => {
  it("shows each tree with its price and a way to add it", () => {
    const { host } = fakeHost();
    render(<CatalogView host={host} data={{ trees: [tree(), tree({ id: "p2", slug: "coast-banksia", name: "Coast Banksia", price: "$22.00" })], query: null }} />);
    expect(screen.getByRole("heading", { name: "Native trees to plant" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Waratah" })).toBeInTheDocument();
    expect(screen.getByText("$22.00")).toBeInTheDocument();
    expect(screen.getAllByAltText("A crimson Waratah")[0]).toHaveAttribute("src", expect.stringContaining("/images/trees/waratah.jpg"));
  });

  it("adds one tree to the cart, then keeps using the same cart", async () => {
    const user = userEvent.setup();
    const { host, calls } = fakeHost({ add_to_cart: () => cartAnswer([line({ quantity: 1 })], "mcg_tok.1.sig") });
    render(<CatalogView host={host} data={{ trees: [tree()], query: null }} />);

    await user.click(screen.getByRole("button", { name: /Add to cart.*Waratah/ }));
    expect(await screen.findByText("1 tree in your cart")).toBeInTheDocument();
    expect(calls[0]).toEqual({ name: "add_to_cart", arguments: { tree: "waratah", quantity: 1 } });

    await user.click(screen.getByRole("button", { name: /Add to cart.*Waratah/ }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]!.arguments.cart_token).toBe("mcg_tok.1.sig");
  });

  it("starts from the cart the assistant already has", async () => {
    const user = userEvent.setup();
    const { host, calls } = fakeHost({ add_to_cart: () => cartAnswer([line()]) });
    render(<CatalogView host={host} data={{ trees: [tree()], query: null, cart_token: "mcg_assistant.9.sig" }} />);
    await user.click(screen.getByRole("button", { name: /Add to cart/ }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.arguments.cart_token).toBe("mcg_assistant.9.sig");
  });

  it("tells the assistant what was added, with the cart token, so the chat stays in step", async () => {
    const user = userEvent.setup();
    const { host } = fakeHost({ add_to_cart: () => cartAnswer([line()], "mcg_tok.1.sig") });
    render(<CatalogView host={host} data={{ trees: [tree()], query: null }} />);
    await user.click(screen.getByRole("button", { name: /Add to cart/ }));
    await waitFor(() => expect(host.updateModelContext).toHaveBeenCalled());
    const text = host.updateModelContext.mock.calls[0]![0].content![0]!.text;
    expect(text).toContain("cart_token: mcg_tok.1.sig");
  });

  it("asks the assistant for details or the cart rather than guessing", async () => {
    const user = userEvent.setup();
    const { host } = fakeHost({ add_to_cart: () => cartAnswer([line()]) });
    render(<CatalogView host={host} data={{ trees: [tree()], query: null }} />);
    await user.click(screen.getByRole("button", { name: /Details about Waratah/ }));
    expect(host.sendMessage).toHaveBeenCalledWith({ role: "user", content: [{ type: "text", text: "Tell me more about the Waratah" }] });
    await user.click(screen.getByRole("button", { name: /Add to cart/ }));
    await user.click(await screen.findByRole("button", { name: "View cart" }));
    expect(host.sendMessage).toHaveBeenLastCalledWith({ role: "user", content: [{ type: "text", text: "Show my cart" }] });
  });

  it("shows why an add failed", async () => {
    const user = userEvent.setup();
    const { host } = fakeHost({ add_to_cart: () => no("You can have at most 100 of one tree.") });
    render(<CatalogView host={host} data={{ trees: [tree()], query: null }} />);
    await user.click(screen.getByRole("button", { name: /Add to cart/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("at most 100");
    expect(screen.queryByText(/in your cart/)).not.toBeInTheDocument();
  });

  it("says when a search found nothing", () => {
    const { host } = fakeHost();
    render(<CatalogView host={host} data={{ trees: [], query: "zzz" }} />);
    expect(screen.getByText("No trees match that.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Trees matching “zzz”" })).toBeInTheDocument();
  });
});

describe("product", () => {
  it("shows the story and facts, credits the photo, and never runs markup from the text", () => {
    const { host } = fakeHost();
    const { container } = render(<ProductView host={host} data={{ tree: detail }} />);
    expect(screen.getByText("bold")).toBeInTheDocument();
    expect(screen.getByText("2-4 metres")).toBeInTheDocument();
    expect(screen.getByText(/Photo: Someone, CC BY 2.0/)).toBeInTheDocument();
    expect(container.querySelector("script")).toBeNull();
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeInTheDocument();
  });

  it("adds a quantity with a trimmed gift note and recipient, and offers the next step", async () => {
    const user = userEvent.setup();
    const { host, calls } = fakeHost({ add_to_cart: () => cartAnswer([line({ quantity: 3, recipient_name: "Mum" })]) });
    render(<ProductView host={host} data={{ tree: detail }} />);
    await user.click(screen.getByRole("button", { name: "More trees" }));
    await user.click(screen.getByRole("button", { name: "More trees" }));
    await user.type(screen.getByLabelText(/Who is it for/), "  Mum ");
    await user.type(screen.getByLabelText(/Gift note/), " Happy birthday ");
    await user.click(screen.getByRole("button", { name: /Add to cart · \$35\.00 × 3/ }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.arguments).toEqual({ tree: "waratah", quantity: 3, gift_note: "Happy birthday", recipient_name: "Mum" });
    expect(await screen.findByRole("button", { name: "Check out" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Check out" }));
    expect(host.sendMessage).toHaveBeenCalledWith({ role: "user", content: [{ type: "text", text: "Check out" }] });
  });

  it("leaves blank notes out of the request", async () => {
    const user = userEvent.setup();
    const { host, calls } = fakeHost({ add_to_cart: () => cartAnswer([line()]) });
    render(<ProductView host={host} data={{ tree: detail }} />);
    await user.type(screen.getByLabelText(/Gift note/), "   ");
    await user.click(screen.getByRole("button", { name: /Add to cart/ }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.arguments).toEqual({ tree: "waratah", quantity: 1 });
  });

  it("stops the quantity at 1 and 100", async () => {
    const user = userEvent.setup();
    const { host } = fakeHost();
    render(<ProductView host={host} data={{ tree: detail }} />);
    expect(screen.getByRole("button", { name: "Fewer trees" })).toBeDisabled();
    for (let i = 0; i < 120; i++) {
      const more = screen.getByRole("button", { name: "More trees" });
      if ((more as HTMLButtonElement).disabled) break;
      await user.click(more);
    }
    expect(screen.getByRole("button", { name: "More trees" })).toBeDisabled();
    expect(within(screen.getByRole("group", { name: "trees" })).getByText("100")).toBeInTheDocument();
  });
});

describe("cart", () => {
  const data = (lines: CartLine[]) => ({ cart: cartOf(lines), cart_token: "mcg_tok.1.sig", guest: true });

  it("lists lines with their notes and the GST in the total", () => {
    const { host } = fakeHost();
    render(<CartView host={host} data={data([line({ recipient_name: "Mum", gift_note: "Happy birthday" })])} />);
    expect(screen.getByText(/For Mum/)).toBeInTheDocument();
    expect(screen.getByText(/Happy birthday/)).toBeInTheDocument();
    expect(screen.getByText("$6.36")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Check out · \$70\.00/ })).toBeEnabled();
  });

  it("changes a quantity through the tool, with the guest's token, and shows the new cart", async () => {
    const user = userEvent.setup();
    const { host, calls } = fakeHost({ update_cart_item: () => cartAnswer([line({ quantity: 3, line_total: "$105.00" })]) });
    render(<CartView host={host} data={data([line()])} />);
    await user.click(screen.getByRole("button", { name: "More of Waratah" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({ name: "update_cart_item", arguments: { item_id: "itm_1", quantity: 3, cart_token: "mcg_tok.1.sig" } });
    expect(await screen.findByText("$105.00")).toBeInTheDocument();
  });

  it("removes a line, and shows the empty cart", async () => {
    const user = userEvent.setup();
    const { host, calls } = fakeHost({ remove_cart_item: () => cartAnswer([]) });
    render(<CartView host={host} data={data([line()])} />);
    await user.click(screen.getByRole("button", { name: /Remove/ }));
    expect(await screen.findByText(/cart is empty/)).toBeInTheDocument();
    expect(calls[0]!.arguments).toMatchObject({ item_id: "itm_1" });
  });

  it("checks out into a payment panel, and drops a stale payment link when the cart changes", async () => {
    const user = userEvent.setup();
    const { host } = fakeHost({
      start_checkout: () => ok("Ready to pay", { checkout_id: "chk_1", payment_url: "https://checkout.stripe.test/pay", cart: cartOf([line()]), cart_token: "mcg_tok.2.sig", expires_at: "" }),
      update_cart_item: () => cartAnswer([line({ quantity: 3 })]),
    });
    render(<CartView host={host} data={data([line()])} />);
    await user.click(screen.getByRole("button", { name: /Check out/ }));
    expect(await screen.findByRole("button", { name: /Pay \$70\.00 securely with Stripe/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "More of Waratah" }));
    // the old payment link was for the old cart: it is gone, and checking out again makes a new one
    await waitFor(() => expect(screen.queryByRole("button", { name: /Pay/ })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: /Check out/ })).toBeInTheDocument();
  });

  it("explains a checkout that fails", async () => {
    const user = userEvent.setup();
    const { host } = fakeHost({ start_checkout: () => no("The payment provider can't be reached right now.") });
    render(<CartView host={host} data={data([line()])} />);
    await user.click(screen.getByRole("button", { name: /Check out/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("payment provider");
  });
});

describe("paying", () => {
  const panel = (tools = {}) => {
    const h = fakeHost(tools);
    render(<PayPanel host={h.host} checkoutId="chk_1" url="https://checkout.stripe.test/pay" total="$70.00" cartToken="mcg_tok.1.sig" />);
    return h;
  };

  it("opens Stripe's page in the person's own browser", async () => {
    const user = userEvent.setup();
    const { host } = panel();
    await user.click(screen.getByRole("button", { name: /Pay \$70\.00/ }));
    expect(host.openLink).toHaveBeenCalledWith({ url: "https://checkout.stripe.test/pay" });
    expect(screen.queryByText(/didn't open the link/)).not.toBeInTheDocument();
  });

  it("shows the address when the host won't open links", async () => {
    const user = userEvent.setup();
    const { host } = panel();
    host.openLink.mockResolvedValueOnce({ isError: true });
    await user.click(screen.getByRole("button", { name: /Pay \$70\.00/ }));
    expect(await screen.findByRole("link", { name: "https://checkout.stripe.test/pay" })).toBeInTheDocument();
  });

  it("says not yet until the payment has gone through, then shows the order", async () => {
    const user = userEvent.setup();
    let paid = false;
    const { host, calls } = panel({
      check_payment: () => (paid ? ok("Paid.", { paid: true, order_id: "PMT-2026-000001", order_url: "https://www.plantmeatree.test/orders/PMT-2026-000001?t=x" }) : ok("Not paid yet", { paid: false, status: "incomplete" })),
    });
    await user.click(screen.getByRole("button", { name: "I've paid" }));
    expect(await screen.findByText(/Not paid yet/)).toBeInTheDocument();
    expect(calls[0]).toEqual({ name: "check_payment", arguments: { checkout_id: "chk_1", cart_token: "mcg_tok.1.sig" } });

    paid = true;
    await user.click(screen.getByRole("button", { name: "I've paid" }));
    expect(await screen.findByText(/Order PMT-2026-000001/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open the order page" }));
    expect(host.openLink).toHaveBeenCalledWith({ url: expect.stringContaining("/orders/PMT-2026-000001") });
  });

  it("reminds that this is a test store", () => {
    panel();
    expect(screen.getByText(/4242 4242 4242 4242/)).toBeInTheDocument();
  });
});

describe("checkout screen", () => {
  it("summarises what is being paid for, gift recipients included", () => {
    const { host } = fakeHost();
    render(<CheckoutView host={host} data={{ checkout_id: "chk_1", payment_url: "https://checkout.stripe.test/pay", cart: cartOf([line({ recipient_name: "Mum" })]), cart_token: null, expires_at: "" }} />);
    expect(screen.getByRole("heading", { name: "Ready to pay $70.00" })).toBeInTheDocument();
    expect(screen.getByText(/2 × Waratah/)).toBeInTheDocument();
    expect(screen.getByText(/for Mum/)).toBeInTheDocument();
  });
});

describe("orders", () => {
  const order = (over: Partial<Order> = {}): Order => ({
    id: "PMT-2026-000001",
    status: "paid",
    channel: "web",
    paid_at: "2026-12-03T00:00:00Z",
    created_at: "2026-12-03T00:00:00Z",
    total: "$70.00",
    gst: "$6.36",
    invoice_pdf_url: "https://pay.stripe.test/invoice.pdf",
    url: "https://www.plantmeatree.test/orders/PMT-2026-000001",
    items: [{ name: "Waratah", botanical_name: "Telopea speciosissima", quantity: 2, unit_price: "$35.00", gift_note: "Happy birthday", recipient_name: "Mum" }],
    ...over,
  });

  it("lists orders, and opens one to show its notes and links", async () => {
    const user = userEvent.setup();
    const { host } = fakeHost();
    render(<OrdersView host={host} data={{ orders: [order(), order({ id: "PMT-2026-000002", status: "planted" })] }} />);
    expect(screen.getByText("Planted")).toBeInTheDocument();
    expect(screen.queryByText(/Happy birthday/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "PMT-2026-000001" }));
    expect(screen.getByText(/Happy birthday/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Tax invoice (PDF)" }));
    expect(host.openLink).toHaveBeenCalledWith({ url: "https://pay.stripe.test/invoice.pdf" });
    await user.click(screen.getByRole("button", { name: "Open order page" }));
    expect(host.openLink).toHaveBeenLastCalledWith({ url: "https://www.plantmeatree.test/orders/PMT-2026-000001" });
  });

  it("shows a single order already open", () => {
    const { host } = fakeHost();
    render(<OrdersView host={host} data={{ orders: [order()] }} />);
    expect(screen.getByRole("heading", { name: "Order PMT-2026-000001" })).toBeInTheDocument();
    expect(screen.getByText(/Happy birthday/)).toBeInTheDocument();
  });

  it("says when there are none", () => {
    const { host } = fakeHost();
    render(<OrdersView host={host} data={{ orders: [] }} />);
    expect(screen.getByText("No orders yet.")).toBeInTheDocument();
  });
});

describe("the single page", () => {
  it("draws the right screen for each kind of tool result", () => {
    const { host } = fakeHost();
    const pay = { checkout_id: "c", payment_url: "https://x", cart: cartOf([line()]), cart_token: null, expires_at: "" };
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ trees: [tree()], query: null }, /Native trees to plant/],
      [{ tree: detail }, /Plant this tree|Plant these trees/],
      [{ cart: cartOf([line()]), cart_token: null, guest: true }, /Your cart/],
      [pay, /Ready to pay/],
      [{ orders: [] }, /No orders yet/],
      [{}, /Nothing to show/],
    ];
    for (const [data, expected] of cases) {
      const { unmount } = render(<StoreView host={host} data={data} />);
      expect(screen.getByText(expected), JSON.stringify(Object.keys(data))).toBeInTheDocument();
      unmount();
    }
  });
});

describe("callTool", () => {
  it("separates success, a refusal, and a lost connection", async () => {
    const good = fakeHost({ t: () => ok("fine", { a: 1 }) });
    expect(await callTool(good.host, "t")).toEqual({ ok: true, data: { a: 1 }, text: "fine" });
    const refused = fakeHost({ t: () => no("not allowed") });
    expect(await callTool(refused.host, "t")).toEqual({ ok: false, message: "not allowed" });
    const lost = fakeHost({});
    expect(await callTool(lost.host, "missing")).toMatchObject({ ok: false });
  });
});
