import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderPage } from "../testing/render.js";
import { ReturnsPage } from "./ReturnsPage.js";

describe("returns page", () => {
  it("states the policy: defective products only, no exchanges, Australian Consumer Law rights kept", () => {
    renderPage(<ReturnsPage />, { route: "/returns" });

    expect(screen.getByRole("heading", { level: 1, name: "Returns and refunds" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "We accept returns for defective products only" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "We don't accept exchanges" })).toBeInTheDocument();
    expect(screen.getByText(/cannot be excluded under the Australian Consumer Law/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "orders@plantmeatree.net" })).toHaveAttribute("href", "mailto:orders@plantmeatree.net");
    expect(document.title).toBe("Returns and refunds · plantmeatree");
  });
});
