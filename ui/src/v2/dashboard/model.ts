// The page itself: where numbers sit when nobody arranged them, the changes a person makes, and how a figure reads.
import type { Item, Link, NumberInfo, Page, Value } from "./queries.ts";

export const MOST = 60;
export const keyOf = (name: string): string => name.trim().replace(/\s+/g, " ").toLowerCase();
export const title = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Math.round(n)));

/** A page nobody arranged yet: every number, in rows. */
export function autoPage(numbers: NumberInfo[]): Page {
  const list = numbers.slice(0, MOST);
  const cols = Math.max(1, Math.ceil(Math.sqrt(list.length * 1.6)));
  const rows = Math.ceil(list.length / cols) || 1;
  return {
    links: [],
    items: list.map((n, i) => {
      const row = Math.floor(i / cols);
      const inRow = row === rows - 1 ? list.length - row * cols : cols;
      return { name: n.name, x: Math.round((((i % cols) + 0.5) / inRow) * 100), y: Math.round(((row + 0.5) / rows) * 100), size: 50 };
    }),
  };
}

/** A meaning somebody suggested that no admin has decided: for a new number, or a change to one that counts. */
export const waiting = (n: NumberInfo | undefined): boolean => !!n?.suggested;
/** A number with no meaning in force yet: only the suggestion. */
export const isNew = (n: NumberInfo | undefined): boolean => waiting(n) && n!.version === 0;

/** What is drawn: the page, and every new number waiting for a decision, however the page was arranged. */
export function withWaiting(page: Page, numbers: NumberInfo[]): Page {
  return numbers.filter(isNew).reduce((p, n) => (has(p, n.name) ? p : add(p, n.name)), page);
}

/** The page with these drawn numbers kept on it, so that a change to one of them can be saved. */
export function keep(page: Page, drawn: Page, ...names: string[]): Page {
  return names.reduce((p, name) => {
    const item = has(drawn, name);
    return !item || has(p, name) ? p : { ...p, items: [...p.items, item] };
  }, page);
}

export const has = (page: Page, name: string): Item | undefined => page.items.find((i) => keyOf(i.name) === keyOf(name));

export function move(page: Page, name: string, x: number, y: number): Page {
  return { ...page, items: page.items.map((i) => (keyOf(i.name) === keyOf(name) ? { ...i, x: clamp(x, 6, 94), y: clamp(y, 8, 92) } : i)) };
}

export function resize(page: Page, name: string, by: number): Page {
  return { ...page, items: page.items.map((i) => (keyOf(i.name) === keyOf(name) ? { ...i, size: clamp(i.size + by, 28, 84) } : i)) };
}

/** Add a number where there is most room. */
export function add(page: Page, name: string): Page {
  let best = { x: 50, y: 50 };
  let room = -1;
  for (let x = 10; x <= 90; x += 4)
    for (let y = 14; y <= 86; y += 4) {
      const d = Math.min(1000, ...page.items.map((i) => Math.hypot((i.x - x) * 1.9, (i.y - y) * 1.35)));
      if (d > room) {
        room = d;
        best = { x, y };
      }
    }
  return { ...page, items: [...page.items, { name, ...best, size: 50 }] };
}

export function remove(page: Page, name: string): Page {
  const gone = keyOf(name);
  return {
    items: page.items.filter((i) => keyOf(i.name) !== gone),
    links: page.links.filter((l) => keyOf(l.from) !== gone && keyOf(l.to) !== gone),
  };
}

export function join(page: Page, from: string, to: string, verb: string): Page {
  const same = (l: Link): boolean => keyOf(l.from) === keyOf(from) && keyOf(l.to) === keyOf(to);
  return { ...page, links: [...page.links.filter((l) => !same(l)), { from, to, verb: verb.slice(0, 40) }] };
}

export function part(page: Page, a: string, b: string): Page {
  const pair = [keyOf(a), keyOf(b)];
  return { ...page, links: page.links.filter((l) => !(pair.includes(keyOf(l.from)) && pair.includes(keyOf(l.to)))) };
}

export function figure(v: number, currency?: string): string {
  const digits = Number.isInteger(v) ? 0 : 2;
  if (currency && /^[A-Z]{3}$/.test(currency))
    return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: digits, maximumFractionDigits: 2 }).format(v);
  return new Intl.NumberFormat("en-US", { minimumFractionDigits: digits, maximumFractionDigits: 2 }).format(v);
}

/** "+2", "−1" or "same"; empty when either side is not known. */
export function change(now: Value | undefined, was: Value | undefined): string {
  if (!now?.known || !was?.known || now.value === undefined || was.value === undefined) return "";
  const d = Math.round((now.value - was.value) * 100) / 100;
  return d === 0 ? "same" : `${d > 0 ? "+" : "−"}${figure(Math.abs(d), now.currency)}`;
}

/** The second half of the sentence on top: what stands out, from the figures the engine gave. */
export function standsOut(rows: { name: string; now: Value | undefined; was: Value | undefined }[]): string {
  const both = rows.flatMap((r) =>
    r.now?.known && r.was?.known && r.now.value !== undefined && r.was.value !== undefined
      ? [{ name: r.name, now: r.now.value, was: r.was.value }]
      : [],
  );
  if (!both.length) return "";
  const rate = (r: { now: number; was: number }): number => (r.was ? (r.now - r.was) / Math.abs(r.was) : r.now ? 9 : 0);
  const up = both.filter((r) => r.now > r.was).sort((a, b) => rate(b) - rate(a));
  const down = both.filter((r) => r.now < r.was);
  if (!up.length && !down.length) return "Nothing changed.";
  const grew = up[0] ? `${title(up[0].name)} grew the most.` : "";
  if (!down.length) return `Nothing fell. ${grew}`;
  return `${grew}${grew ? " " : ""}${title(down.slice(0, 2).map((r) => r.name).join(" and "))} fell.`;
}
