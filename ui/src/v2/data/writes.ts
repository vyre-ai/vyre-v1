// What a write in Data needs besides the write: the id of a row just added, and a key for a column just named.

const waiting = new WeakMap<object, Promise<string | undefined>>();
const idOf = (answer: unknown): string | undefined => {
  const id = answer && typeof answer === "object" ? (answer as { id?: unknown }).id : undefined;
  return typeof id === "string" ? id : undefined;
};

/** Remember that this row is being saved. Its id is written on it once the server names it. */
export function newRow(row: Record<string, unknown>, answer: Promise<unknown>): void {
  waiting.set(
    row,
    answer.then(
      (a) => {
        const id = idOf(a);
        if (id) row["id"] = id;
        return id;
      },
      () => undefined,
    ),
  );
}

/** The id to open a row by. Nothing for a row that was not saved; `fallback` for a sample row, which has no id at all. */
export async function rowId(row: Record<string, unknown>, fallback: string): Promise<string | undefined> {
  if (typeof row["id"] === "string") return row["id"];
  const pending = waiting.get(row);
  return pending ? pending : fallback;
}

/** Each changed cell with its row's id, waiting for a row that is still being saved. */
export async function withRowIds<C extends { row: number }>(cells: C[], rows: Array<Record<string, unknown> | undefined>): Promise<Array<C & { rowId?: string }>> {
  return Promise.all(
    cells.map(async (c) => {
      const row = rows[c.row];
      const id = row ? await rowId(row, "") : undefined;
      return id ? { ...c, rowId: id } : c;
    }),
  );
}

/**
 * The server keeps money as an amount with its currency, so a bare number typed into a money column is sent as both: the row's own currency, else the column's.
 * The row is marked with it too, so the cell reads right before the table is fetched again.
 */
export function asMoney<C extends { row: number; key: string; value: unknown }>(cells: C[], cols: ReadonlyArray<{ k: string; unit?: string; cur?: string }>, rows: Array<Record<string, unknown> | undefined>): C[] {
  return cells.map((c) => {
    const col = cols.find((x) => x.k === c.key);
    if (!col?.unit || typeof c.value !== "number") return c;
    const row = rows[c.row];
    const currency = String(row?.[`${c.key}__cur`] || col.cur || col.unit);
    if (row) row[`${c.key}__cur`] = currency;
    return { ...c, value: { amount: c.value, currency } };
  });
}

/** A key for a column a person named. The `added_` start keeps it on screen past the columns a table shows by itself. */
export function columnKey(name: string, taken: string[]): string {
  const base = `added_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "column"}`;
  let key = base;
  for (let n = 2; taken.includes(key); n++) key = `${base}_${n}`;
  return key;
}

/** The server takes this many rows in one change (records.update_many). */
const ROWS_AT_ONCE = 200;
const NOT_ADDED = "A new row could not be added.";
type Refusal = { sentence?: string; cause?: { refused?: number; why?: string } };

/**
 * Send changed cells in groups the server takes, and fail once for all of them: how many rows did not save, and the first reason. `partial` says that some did save.
 * A cell without an id beside cells with one belongs to a new row the server refused: it must not hold back the others.
 */
export async function sendCells<C extends { row: number; rowId?: string }>(cells: C[], send: (group: C[]) => Promise<unknown>): Promise<void> {
  const some = cells.some((c) => c.rowId);
  const rows = new Map<number, C[]>();
  let refused = 0, why = "";
  const lost = new Set<number>();
  for (const c of cells) {
    if (some && !c.rowId) lost.add(c.row);
    else rows.set(c.row, [...(rows.get(c.row) ?? []), c]);
  }
  if (lost.size) { refused = lost.size; why = NOT_ADDED; }
  const all = [...rows.values()], total = all.length + lost.size;
  for (let n = 0; n < all.length; n += ROWS_AT_ONCE) {
    const group = all.slice(n, n + ROWS_AT_ONCE);
    try {
      await send(group.flat());
    } catch (e) {
      const x = e as Refusal;
      refused += x.cause?.refused ?? group.length;
      why ||= x.cause?.why ?? x.sentence ?? "";
    }
  }
  if (refused) throw Object.assign(new Error(why), { sentence: `${total > 1 ? `${refused} of ${total} rows did not save. ` : ""}${why}`.trim(), partial: refused < total });
}

/** The line under the table after a failed save. A reason already on show stays: the first thing that went wrong explains the rest. */
export function notSaved(shown: { text: string } | null | undefined, said: string, here: boolean, partial: boolean): string {
  if (shown?.text.startsWith(FAILED)) return shown.text;
  const only = partial ? "What did not save is only on this screen" : "It is only on this screen";
  return [FAILED, said, here ? `${only} and will be gone when you open the table again.` : ""].filter(Boolean).join(" ");
}
const FAILED = "That did not save.";
