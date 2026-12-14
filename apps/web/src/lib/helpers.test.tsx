import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { channelLabel, channelWho } from "./channels.js";
import { formatDate, sentence } from "./format.js";
import { Prose } from "./markdown.js";
import { safeReturnTo } from "./safe-path.js";

describe("safeReturnTo", () => {
  it("keeps a path on this site, with its query and hash", () => {
    expect(safeReturnTo("/account/history?channel=mcp#top")).toBe("/account/history?channel=mcp#top");
    expect(safeReturnTo("/")).toBe("/");
  });

  it.each([
    ["//evil.example", "protocol-relative"],
    ["/.//evil.example", "dot segment that normalises to protocol-relative"],
    ["/a/..//evil.example", "parent segment that normalises to protocol-relative"],
    ["/\\evil.example", "backslash"],
    ["https://evil.example/", "absolute"],
    ["javascript:alert(1)", "script"],
    ["account", "no leading slash"],
    ["", "empty"],
  ])("refuses %s (%s)", (raw) => {
    expect(safeReturnTo(raw)).toBe("/");
  });

  it("uses the fallback you give it", () => {
    expect(safeReturnTo(null, "/cart")).toBe("/cart");
    expect(safeReturnTo(undefined, "/cart")).toBe("/cart");
  });
});

describe("Prose", () => {
  it("makes paragraphs and bold text", () => {
    const { container } = render(<Prose text={"First **bold** bit.\n\nSecond *soft* one."} />);
    expect(container.querySelectorAll("p")).toHaveLength(2);
    expect(container.querySelector("strong")).toHaveTextContent("bold");
    expect(container.querySelector("em")).toHaveTextContent("soft");
  });

  it("shows markup as text instead of running it", () => {
    const { container } = render(<Prose text={'<img src=x onerror="alert(1)"> and <script>alert(1)</script>'} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeInTheDocument();
  });
});

describe("formatting", () => {
  it("shows dates in Sydney time", () => {
    // 2026-12-03 23:00 UTC is already the next day in Sydney (UTC+11 in summer)
    expect(formatDate("2026-12-03T23:00:00Z")).toBe("4 Dec 2026");
    expect(formatDate("garbage")).toBe("");
  });

  it("turns action codes into sentences", () => {
    expect(sentence("cart.add")).toBe("Cart add");
    expect(sentence("payment.completed")).toBe("Payment completed");
  });

  it("names who did something", () => {
    expect(channelLabel("mcp")).toBe("AI assistant");
    expect(channelLabel("something_new")).toBe("something_new");
    expect(channelWho("mcp", "Claude")).toBe("Claude");
    expect(channelWho("web", null)).toBe("Website");
  });
});
