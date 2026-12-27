// Records and mail lists for an agent in a chat that others read, a page at a time (invoke.ts, openRows). What somebody there may not open is left out, and a page that is left short says that something was there: ask for one
// row about a guess, and an empty page with more behind it is a yes. So a page is filled with rows everybody there may open, and there is a next one only when more of those follow.
// Where the next page starts is kept here under a word that says nothing: the store's own cursor holds the values of the last row it looked at, also of one that is closed.

import { othersFirst } from "./others-first.ts";

/** Where to go on: a page of the store, and the rows of it that were given already. `skip`: open rows to pass over first. */
interface Spot {
  cursor?: string;
  given: ReadonlySet<string>;
  skip: number;
}
type Row = Record<string, unknown>;
/** The rows stand under the name the list gives them. */
export type OpenPage = Record<string, unknown> & { next?: string; total?: number };

export interface PagedList {
  /** How many rows it gives when nobody says. */
  usual: number;
  /** How many are looked at together, at least. Who may open a mail is asked for each one, so those are looked at in smaller steps. */
  together: number;
  /** Where its rows stand, and what names one. */
  rows: string;
  id: string;
  /** What else it says, that is of the question and not of a row. */
  keeps: readonly string[];
}
const records = { together: 100, rows: "rows", id: "id", keeps: [] };
const mail = { usual: 50, together: 50, rows: "rows", id: "id", keeps: ["showing"] };
/** The lists that are read this way (modules/records/handlers/query.ts, modules/inbox/handlers/views.ts). */
export const PAGED: Readonly<Record<string, PagedList>> = {
  "records.query": { ...records, usual: 200 },
  "records.search": { ...records, usual: 50 },
  "inbox.list_by_contact": mail,
  "inbox.unmatched": mail,
  "inbox.list_by_thread": { ...mail, rows: "threads", id: "threadId" },
};

/** The most rows one page gives (the same two files). */
export const MOST_ROWS = 500;
/** How many rows are looked through before it is said that there are too many. */
const MOST_LOOKED = 4000;
const MAX_SPOTS = 2000;
const HOUR = 3_600_000;
/** So many more than asked for: whether an open row follows a full page is then mostly seen in the same look, also when a few were closed. Without it every full page is read twice. */
const AHEAD = 20;
/** How many rows are looked at together. One number for a question and all its pages: the store refuses a cursor of a page of another size. */
const lookedAt = (list: PagedList, limit: number): number => Math.min(MOST_ROWS, Math.max(list.together, limit + AHEAD));

const rowsOf = (list: PagedList, v: unknown): Row[] => {
  const rows = (v as Row | null)?.[list.rows];
  if (!Array.isArray(rows)) throw new Error("a page of a list without rows");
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
    list: PagedList;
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
    const size = lookedAt(q.list, q.limit);
    const pages = Math.max(40, Math.ceil(MOST_LOOKED / size));
    for (let n = 0; n < pages; n++) {
      const got = (await q.page(size, cursor)) as Row;
      const page = { [q.list.rows]: rows, ...Object.fromEntries(q.list.keeps.filter((k) => got[k] !== undefined).map((k) => [k, got[k]])) };
      const here = new Set(given);
      for (const row of rowsOf(q.list, await q.left(got))) {
        const id = String(row[q.list.id]);
        if (here.has(id)) continue;
        if (skip === 0 && rows.length === q.limit) return { ...page, next: keep(q.about, { ...(cursor === undefined ? {} : { cursor }), given: here, skip: 0 }) };
        here.add(id);
        if (skip > 0) skip--;
        else rows.push(row);
      }
      const { next, total } = got;
      if (typeof next !== "string") return { ...page, ...(typeof total === "number" && q.cursor === undefined && q.offset === 0 ? { total: rows.length } : {}) };
      cursor = next;
      given = new Set();
      await othersFirst();
    }
    return "many";
  };
}
