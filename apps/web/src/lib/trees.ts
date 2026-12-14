import { attributesOf, type Product } from "./types.js";

export type Season = "spring" | "summer" | "autumn" | "winter";
export type Size = "small" | "medium" | "tall";

/** Southern-hemisphere seasons: that is where the trees are. */
const SEASONS: Season[] = ["spring", "summer", "autumn", "winter"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
// month index (0 = January) -> season
const SEASON_OF_MONTH: Season[] = ["summer", "summer", "autumn", "autumn", "autumn", "winter", "winter", "winter", "spring", "spring", "spring", "summer"];

export const SEASON_LABELS: Record<Season, string> = { spring: "Spring", summer: "Summer", autumn: "Autumn", winter: "Winter" };
export const SIZE_LABELS: Record<Size, string> = {
  small: "Small (up to 5 m)",
  medium: "Medium (5 to 15 m)",
  tall: "Tall (over 15 m)",
};

type Token = { kind: "month"; i: number } | { kind: "season"; i: number };

function tokens(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.toLowerCase().matchAll(/january|february|march|april|may|june|july|august|september|october|november|december|spring|summer|autumn|winter/g)) {
    const word = m[0];
    const mi = MONTHS.indexOf(word);
    out.push(mi >= 0 ? { kind: "month", i: mi } : { kind: "season", i: SEASONS.indexOf(word as Season) });
  }
  return out;
}

const seasonOf = (t: Token): Season => (t.kind === "month" ? (SEASON_OF_MONTH[t.i] as Season) : (SEASONS[t.i] as Season));

/**
 * Which seasons a tree flowers in, read from free text such as "cream blossom, November to January",
 * "pale yellow spikes, autumn to winter" or "small figs ripening through the year".
 */
export function floweringSeasons(text: string | undefined): Season[] {
  if (!text) return [];
  const lower = text.toLowerCase();
  if (/(through|all|throughout)[^,]*\byear\b/.test(lower)) return [...SEASONS];
  const found = tokens(text);
  if (found.length === 0) return [];
  const first = found[0] as Token;
  const last = found[found.length - 1] as Token;

  const out = new Set<Season>();
  if (found.length >= 2 && /\bto\b/.test(lower)) {
    if (first.kind === "month" && last.kind === "month") {
      // every month from the first to the last, wrapping past December
      for (let m = first.i; ; m = (m + 1) % 12) {
        out.add(SEASON_OF_MONTH[m] as Season);
        if (m === last.i) break;
      }
    } else {
      for (let s = SEASONS.indexOf(seasonOf(first)); ; s = (s + 1) % 4) {
        out.add(SEASONS[s] as Season);
        if (s === SEASONS.indexOf(seasonOf(last))) break;
      }
    }
  } else {
    for (const t of found) out.add(seasonOf(t));
  }
  return SEASONS.filter((s) => out.has(s));
}

/** "15-25" -> 25 (the height it can reach). */
export function maxHeight(range: string | undefined): number | null {
  if (!range) return null;
  const nums = range.match(/\d+(\.\d+)?/g)?.map(Number);
  return nums && nums.length > 0 ? Math.max(...nums) : null;
}

export function sizeOf(p: Product): Size | null {
  const h = maxHeight(attributesOf(p).mature_height_m);
  if (h === null) return null;
  return h <= 5 ? "small" : h <= 15 ? "medium" : "tall";
}

export interface TreeFilters {
  text: string;
  size: Size | "";
  season: Season | "";
}

export function filterTrees(trees: Product[], f: TreeFilters): Product[] {
  const q = f.text.trim().toLowerCase();
  return trees.filter((p) => {
    if (q && !`${p.name} ${p.botanical_name}`.toLowerCase().includes(q)) return false;
    if (f.size && sizeOf(p) !== f.size) return false;
    if (f.season && !floweringSeasons(attributesOf(p).flowering).includes(f.season)) return false;
    return true;
  });
}
