// What a call changes when it finds the thing by itself: a page by its title, records by the columns the rows are matched on. The check on closed words has to know who reads that very thing, and the input holds no id of it.
import { pageWritten } from "../../../lib/page-files.ts";

type Obj = Record<string, unknown>;
type Call = (cap: string, input: unknown) => Promise<unknown>;

const rec = (v: unknown): Obj => (v !== null && typeof v === "object" ? (v as Obj) : {});
const list = (v: unknown): unknown[] => {
  if (!Array.isArray(v)) throw new Error("a list was expected");
  return v;
};
/** One look for each row: a longer list is not looked up, and counts as a place a guest reads. */
const MAX_ROWS = 200;

/** The saved records these rows change. Rows that match nothing become new records. */
async function matched(call: Call, i: Obj): Promise<string[]> {
  if (i.createOnly === true || i.skipExisting === true) return [];
  const match = list(i.match).map(String);
  const rows = list(i.rows).map(rec);
  if (rows.length > MAX_ROWS) throw new Error("too many rows to look up");
  const found = new Set<string>();
  for (const row of rows) {
    const filter = { and: match.map((field) => ({ field, op: "eq", value: row[field] })) };
    for (const r of list(rec(await call("records.query", { type: i.type, filter, limit: 100 })).rows)) {
      const id = rec(r).id;
      if (typeof id !== "string") throw new Error("the record has no id");
      found.add(id);
    }
  }
  return [...found];
}

/** What to look at to know where the words of this call land: its input, and what it finds by itself. Null: that cannot be told, so it counts as a place a guest reads. */
export async function landsOn(db: Parameters<typeof pageWritten>[0], call: Call, cap: string, input: unknown, owners: readonly string[]): Promise<readonly unknown[] | null> {
  // publishing writes to the page only: a file or folder it is made from is where the words come from
  if (cap === "sites.artifact_publish") return pageWritten(db, input, owners);
  if (cap !== "records.bulk_upsert") return [input];
  try {
    return [input, ...(await matched(call, rec(input)))];
  } catch {
    return null; // standard-ok: not known counts as a place a guest reads
  }
}
