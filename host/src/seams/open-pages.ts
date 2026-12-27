// Records for an agent in a chat that others read, a page at a time (invoke.ts, openRows). What somebody there may not open is left out, and a page that is left short says that something was there: ask for one
// row about a guess, and an empty page with more behind it is a yes. So a page is filled with rows everybody there may open, and there is a next one only when more of those follow.
// Where the next page starts is kept here under a word that says nothing: the store's own cursor holds the values of the last row it looked at, also of one that is closed.

import { othersFirst } from "./others-first.ts";

/** Where to go on: a page of the store, and the rows of it that were given already. `skip`: open rows to pass over first. */
interface Spot {
  cursor?: string;
  given: ReadonlySet<string>;
  skip: number;
}
interface Row {
  id?: unknown;
}
export interface OpenPage {
  rows: unknown[];
  next?: string;
  total?: number;
}

/** The lists that are read this way, and how many rows each gives when nobody says (modules/records/handlers/query.ts). */
export const PAGED: Readonly<Record<string, number>> = { "records.query": 200, "records.search": 50 };

/** The most rows one page gives (modules/records/handlers/query.ts). */
export const MOST_ROWS = 500;
const MAX_PAGES = 40;
const MAX_SPOTS = 2000;
const HOUR = 3_600_000;
/** How many rows are looked at together. One number for a question and all its pages: the store refuses a cursor of a page of another size. */
const lookedAt = (limit: number): number => Math.min(MOST_ROWS, Math.max(100, limit));

const rowsOf = (v: unknown): Row[] => {
  const rows = (v as { rows?: unknown } | null)?.rows;
  if (!Array.isArray(rows)) throw new Error("a page of records without rows");
  return rows as Row[];
};

export function openPages(d: { now: () => number; word: () => string }) {
  const spots = new Map<string, { about: string; spot: Spot; until: number }>();
  const keep = (about: string, spot: Spot): string => {
    for (const [w, s] of spots) if (s.until <= d.now()) spots.delete(w);
    if (spots.size >= MAX_SPOTS) spots.delete(spots.keys().next().value!);
    const word = d.word();
    spots.set(word, { about, spot, until: d.now() + HOUR });
    return word;
  };
  /** `about`: who asks what, and where. `page`: so many rows of the store. `left`: what everybody in the chat may open of them. "lost": the cursor is not from here. "many": too much closed in between. */
  return async (q: {
    about: string;
    limit: number;
    offset: number;
    cursor?: string | undefined;
    page: (limit: number, cursor?: string) => Promise<unknown>;
    left: (rows: unknown) => Promise<unknown>;
  }): Promise<OpenPage | "lost" | "many"> => {
    const saved = q.cursor === undefined ? undefined : spots.get(q.cursor);
    if (q.cursor !== undefined && (saved?.about !== q.about || saved.until <= d.now())) return "lost";
    let { cursor, given, skip }: Spot = saved?.spot ?? { given: new Set(), skip: q.offset };
    const rows: unknown[] = [];
    for (let n = 0; n < MAX_PAGES; n++) {
      const got = await q.page(lookedAt(q.limit), cursor);
      const here = new Set(given);
      for (const row of rowsOf(await q.left(got))) {
        const id = String(row.id);
        if (here.has(id)) continue;
        if (skip === 0 && rows.length === q.limit) return { rows, next: keep(q.about, { ...(cursor === undefined ? {} : { cursor }), given: here, skip: 0 }) };
        here.add(id);
        if (skip > 0) skip--;
        else rows.push(row);
      }
      const { next, total } = got as { next?: unknown; total?: unknown };
      if (typeof next !== "string") return { rows, ...(typeof total === "number" && q.cursor === undefined && q.offset === 0 ? { total: rows.length } : {}) };
      cursor = next;
      given = new Set();
      await othersFirst();
    }
    return "many";
  };
}
