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

/** A key for a column a person named. The `added_` start keeps it on screen past the columns a table shows by itself. */
export function columnKey(name: string, taken: string[]): string {
  const base = `added_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "column"}`;
  let key = base;
  for (let n = 2; taken.includes(key); n++) key = `${base}_${n}`;
  return key;
}
