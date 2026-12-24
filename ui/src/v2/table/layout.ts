// Where everything stands in the tall body: group headers, rows and detail blocks, each with a top and a height. Pure: the same input gives the same layout, and the window
// for a scroll position is found by bisection, so thousands of rows with blocks of different heights stay cheap.
import type { Range } from "./columns.ts";

export interface GroupInfo {
  value: string;
  label: string;
  /** All rows of the group, folded or not. */
  count: number;
  collapsed: boolean;
  /** Where its visible rows start in the shown rows, and how many are visible (0 when folded). */
  from: number;
  n: number;
  /** Rows of this group left out by its page size (a "Show N more" line stands in their place). */
  hidden: number;
}

export type Item = { k: "row"; ri: number } | { k: "group"; g: number } | { k: "detail"; ri: number } | { k: "total"; g: number } | { k: "more"; g: number };

export interface Layout {
  items: Item[];
  tops: number[];
  heights: number[];
  total: number;
  /** Row position (in the shown rows) to its item. */
  rowItem: number[];
}

export interface LayoutInput {
  rowH: number;
  count: number;
  groups: readonly GroupInfo[];
  /** Pixels of the detail under shown row `ri`, or null for none (only asked for rows whose detail is open). */
  detail(ri: number): number | null;
  isOpen(ri: number): boolean;
  /** A totals line under each group that shows rows. */
  totals?: boolean;
}

export function buildLayout(inp: LayoutInput): Layout {
  const items: Item[] = [];
  const tops: number[] = [];
  const heights: number[] = [];
  const rowItem: number[] = [];
  let y = 0;
  const push = (it: Item, h: number): number => {
    items.push(it);
    tops.push(y);
    heights.push(h);
    y += h;
    return items.length - 1;
  };
  const row = (ri: number): void => {
    rowItem[ri] = push({ k: "row", ri }, inp.rowH);
    if (inp.isOpen(ri)) {
      const d = inp.detail(ri);
      if (d !== null && d > 0) push({ k: "detail", ri }, d);
    }
  };
  if (inp.groups.length) {
    inp.groups.forEach((g, gi) => {
      push({ k: "group", g: gi }, inp.rowH);
      for (let i = 0; i < g.n; i++) row(g.from + i);
      if (g.hidden > 0) push({ k: "more", g: gi }, inp.rowH);
      if (inp.totals && g.n > 0) push({ k: "total", g: gi }, inp.rowH);
    });
  } else for (let ri = 0; ri < inp.count; ri++) row(ri);
  return { items, tops, heights, total: y, rowItem };
}

/** The items to draw for a scroll position: those in view plus `buffer` rows' worth of pixels on each side. */
export function windowItems(l: Layout, scrollTop: number, viewH: number, bufferPx: number): Range {
  const n = l.items.length;
  if (!n) return { start: 0, end: 0 };
  const lo = Math.max(0, scrollTop) - bufferPx;
  const hi = Math.max(0, scrollTop) + Math.max(0, viewH) + bufferPx;
  let a = 0;
  let b = n;
  while (a < b) {
    const mid = (a + b) >> 1;
    if ((l.tops[mid] ?? 0) + (l.heights[mid] ?? 0) <= lo) a = mid + 1;
    else b = mid;
  }
  const start = a;
  a = start;
  b = n;
  while (a < b) {
    const mid = (a + b) >> 1;
    if ((l.tops[mid] ?? 0) < hi) a = mid + 1;
    else b = mid;
  }
  return { start, end: a };
}
