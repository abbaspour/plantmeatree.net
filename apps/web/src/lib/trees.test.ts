import { describe, expect, it } from "vitest";
import { filterTrees, floweringSeasons, maxHeight, sizeOf } from "./trees.js";
import type { Product } from "./types.js";

const tree = (name: string, attributes: Record<string, unknown>): Product => ({
  id: name,
  slug: name.toLowerCase(),
  name,
  botanical_name: `${name} botanicus`,
  short_description: "",
  description_md: "",
  price_cents: 2000,
  currency: "AUD",
  image_url: null,
  image_alt: null,
  image_credit: null,
  attributes,
});

describe("floweringSeasons, on the real catalogue wording", () => {
  it("expands a month range across the year end", () => {
    expect(floweringSeasons("cream blossom, November to January")).toEqual(["spring", "summer"]);
    expect(floweringSeasons("crimson flower heads, September to November")).toEqual(["spring"]);
  });

  it("reads seasons, including 'late' and 'early'", () => {
    expect(floweringSeasons("pale yellow spikes, autumn to winter")).toEqual(["autumn", "winter"]);
    expect(floweringSeasons("scarlet bells, late spring to summer")).toEqual(["spring", "summer"]);
    expect(floweringSeasons("fluffy white blossom, spring to early summer")).toEqual(["spring", "summer"]);
  });

  it("says every season for 'through the year'", () => {
    expect(floweringSeasons("small figs ripening through the year")).toEqual(["spring", "summer", "autumn", "winter"]);
  });

  it("copes with nothing to read", () => {
    expect(floweringSeasons(undefined)).toEqual([]);
    expect(floweringSeasons("mysterious")).toEqual([]);
  });
});

describe("size", () => {
  it("uses the height a tree can reach", () => {
    expect(maxHeight("15-25")).toBe(25);
    expect(maxHeight("2-4")).toBe(4);
    expect(maxHeight("about 8")).toBe(8);
    expect(maxHeight(undefined)).toBeNull();
  });

  it("sorts trees into small, medium and tall", () => {
    expect(sizeOf(tree("Waratah", { mature_height_m: "2-4" }))).toBe("small");
    expect(sizeOf(tree("Banksia", { mature_height_m: "5-15" }))).toBe("medium");
    expect(sizeOf(tree("Apple", { mature_height_m: "15-25" }))).toBe("tall");
    expect(sizeOf(tree("Mystery", {}))).toBeNull();
  });
});

describe("filterTrees", () => {
  const all = [
    tree("Waratah", { mature_height_m: "2-4", flowering: "crimson, September to November" }),
    tree("Banksia", { mature_height_m: "5-15", flowering: "spikes, autumn to winter" }),
    tree("Apple", { mature_height_m: "15-25", flowering: "blossom, November to January" }),
  ];

  it("matches the name or the botanical name, ignoring case", () => {
    expect(filterTrees(all, { text: "wara", size: "", season: "" }).map((t) => t.name)).toEqual(["Waratah"]);
    expect(filterTrees(all, { text: "BANKSIA BOTANICUS", size: "", season: "" }).map((t) => t.name)).toEqual(["Banksia"]);
  });

  it("combines size and season", () => {
    expect(filterTrees(all, { text: "", size: "tall", season: "" }).map((t) => t.name)).toEqual(["Apple"]);
    expect(filterTrees(all, { text: "", size: "", season: "winter" }).map((t) => t.name)).toEqual(["Banksia"]);
    expect(filterTrees(all, { text: "", size: "tall", season: "winter" })).toEqual([]);
  });

  it("returns everything with no filters", () => {
    expect(filterTrees(all, { text: "  ", size: "", season: "" })).toHaveLength(3);
  });
});
