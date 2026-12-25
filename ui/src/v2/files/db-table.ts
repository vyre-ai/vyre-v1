// One table of a connected database, shown as it is now in the shared table. Reading only: a change is asked for, and is not typed here.
// It owns its element, so the screen around it can redraw without losing the place in the table.
import { mountTable } from "../table/index.ts";
import type { TableHandle, TableRow } from "../table/types.ts";
import type { SurfaceData } from "../surface.ts";
import { shape } from "../shape.ts";

interface Page {
  columns: { name: string; type: string; key: boolean }[];
  rows: (string | null)[][];
  more: boolean;
}

export interface DbTable {
  el: HTMLElement;
  unmount(): void;
}

const NUMBER = /int|numeric|decimal|real|double|money/i;

export function dbTable(doc: Document, data: SurfaceData, databaseId: string, table: string, name: string, open?: (rowId: string) => void): DbTable {
  const el = doc.createElement("div");
  el.className = "fdb";
  const grid = doc.createElement("div");
  const note = doc.createElement("p");
  note.className = "ds7 em7";
  const button = doc.createElement("button");
  button.className = "mr";
  el.append(note, grid, button);
  let handle: TableHandle | null = null;
  let gone = false;
  let busy = false;
  const rows: TableRow[] = [];

  const say = (text: string): void => {
    note.textContent = text;
    note.hidden = !text;
  };
  const offer = (text: string): void => {
    button.textContent = text;
    button.hidden = !text;
  };

  async function read(): Promise<void> {
    if (busy) return;
    busy = true;
    offer("");
    if (!handle) {
      note.innerHTML = shape("rows", 5); // standard-ok: fixed markup
      note.hidden = false;
    }
    try {
      const page = (await data.get("files.place.dbRows", { databaseId, table, offset: rows.length })) as Page;
      if (gone) return;
      const start = rows.length;
      // columns are keyed by position: a database may name a column "id", which is the table's own word for a row
      rows.push(...page.rows.map((r, i) => Object.fromEntries([["id", String(start + i)], ...r.map((v, c) => [`c${c}`, v] as const)]) as TableRow));
      if (handle) handle.setRows(rows);
      else {
        handle = mountTable(grid, {
          label: name,
          columns: page.columns.map((c, i) => ({ key: `c${i}`, title: c.name, ...(NUMBER.test(c.type) ? { kind: "number" as const, width: "120px" } : {}) })),
          rows,
          emptyText: "No rows in this table.",
          ...(open
            ? {
                openArrow: true,
                onOpen: (row: TableRow) => {
                  // the row's page is named by its place and its key, so a table that changed meanwhile is noticed
                  const key = Math.max(0, page.columns.findIndex((c) => c.key));
                  open(`db~${databaseId}~${row.id}~${encodeURIComponent(String(row[`c${key}`] ?? ""))}~${table}`);
                },
              }
            : {}),
        });
      }
      say("");
      offer(page.more ? "More" : "");
    } catch {
      if (gone) return;
      say(rows.length ? "" : "The database could not be read.");
      offer(rows.length ? "Could not read more. Try again" : "Try again");
    } finally {
      busy = false;
    }
  }

  // the screen around this one listens for presses by data-a; this button carries none
  button.addEventListener("click", () => void read());
  offer("");
  void read();
  return {
    el,
    unmount(): void {
      gone = true;
      handle?.unmount();
      el.remove();
    },
  };
}
