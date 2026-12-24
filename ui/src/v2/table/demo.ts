// A small surface that mounts the shared table on sample rows: what the harness and the table's tests drive.
// Start tokens: rows=5000, loading, empty, find, and one for each option: group, detail, marks, select, fill, paste, undo.
import type { Surface, SurfaceCtx } from "../surface.ts";
import { mountTable } from "./table.ts";
import type { CellBlock, EditRecord, TableColumn, TableHandle, TableOptions, TableRow } from "./types.ts";

export const COLUMNS: readonly TableColumn[] = [
  { key: "name", title: "Customer", width: "minmax(160px,1.6fr)", min: 160, editable: true },
  { key: "plan", title: "Plan", kind: "choice", choices: ["Starter", "Team", "Business"], width: "110px", min: 110, drop: 2, editable: true },
  { key: "seats", title: "Seats", kind: "number", width: "80px", min: 80, drop: 3, editable: true },
  { key: "owner", title: "Owner", width: "110px", min: 110, drop: 4 },
  { key: "spoke", title: "Last spoke", width: "120px", min: 120, drop: 5 },
];

function rowsOf(v: unknown): TableRow[] {
  return Array.isArray(v) ? (v as TableRow[]) : [];
}

export function mount(host: HTMLElement, ctx0: SurfaceCtx): Surface {
  let ctx = ctx0;
  let dead = false;
  let rows: TableRow[] = [];
  const n = Number((ctx.start ?? []).find((t) => t.startsWith("rows="))?.slice(5)) || 318;
  const mode = (t: string): boolean => (ctx.start ?? []).includes(t);
  host.dataset["theme"] = ctx.theme;
  const textOf = (r: TableRow | undefined, key: string): string => {
    const v = r?.[key];
    return v == null ? "" : String(v);
  };

  /** What a fill or a paste does here: write each value through the surface's own action, show it, and keep it for undo. */
  const write = async (edits: EditRecord[]): Promise<void> => {
    await Promise.all(edits.map((e) => ctx.data.act("table.edit", { id: e.rowId, key: e.key, value: e.after })));
    const by = new Map(edits.map((e) => [`${e.rowId}/${e.key}`, e.after]));
    rows = rows.map((r) => {
      const out: TableRow = { ...r };
      for (const c of COLUMNS) {
        const v = by.get(`${r.id}/${c.key}`);
        if (v !== undefined) out[c.key] = c.kind === "number" ? Number(v) : v;
      }
      return out;
    });
    table.setRows(rows);
    table.record(edits);
  };
  const edit = (rowId: string, key: string, after: string): EditRecord => ({ rowId, key, before: textOf(rows.find((r) => r.id === rowId), key), after });

  const options: TableOptions = {
    label: "Customers",
    columns: COLUMNS,
    rows: [],
    loading: true,
    find: mode("find"),
    selectable: mode("select") || mode("fill") || mode("paste") || mode("confirm"),
    undo: mode("undo"),
    onEdit: async (row, col, value) => {
      await ctx.data.act("table.edit", { id: row.id, key: col.key, value });
      rows = rows.map((r) => (r.id === row.id ? { ...r, [col.key]: col.kind === "number" ? Number(value) : value } : r));
    },
    onOpen: (row) => ctx.onOpen({ kind: "customer", id: row.id }),
    source: (row, col) => (col.key === "name" ? { title: textOf(row, "name"), lines: ["Typed by Priya.", `Row ${row.id}`], action: { label: "See the history", run: () => ctx.onAction({ type: "history", id: row.id }) } } : null),
    onSelect: (b: CellBlock | null) => ctx.onAction({ type: "select", block: b }),
    onGroup: (value, collapsed) => ctx.onAction({ type: "group", value, collapsed }),
    onDetail: (row, open) => ctx.onAction({ type: "detail", id: row.id, open }),
    onHistory: (s) => ctx.onAction({ type: "history-state", ...s }),
    onError: (e) => ctx.onAction({ type: "error", message: e instanceof Error ? e.message : String(e) }),
  };
  if (mode("group")) options.group = { key: "plan", order: ["Starter", "Team", "Business"], label: (v, c) => `${v}, ${c}` };
  if (mode("detail")) options.detail = { height: (r) => (r.id === "r2" ? null : r.id === "r1" ? 120 : 64), render: (into, r) => void (into.textContent = `Notes for ${textOf(r, "name")}. Last spoke ${textOf(r, "spoke")}.`) };
  if (mode("check")) {
    options.checkable = true;
    options.bulk = [{ key: "ask", label: "Ask Otto to check these" }];
    options.onCheck = (ids) => ctx.onAction({ type: "check", ids });
    options.onBulk = (action, picked) => ctx.onAction({ type: "bulk", action, ids: picked.map((r) => r.id) });
  }
  if (mode("hmenu")) {
    options.headerMenu = true;
    options.columns = [...COLUMNS.slice(0, 3), { key: "extra", title: "Seat price", kind: "number", width: "110px", min: 110, drop: 6, value: (r) => (typeof r["seats"] === "number" ? r["seats"] * 29 : null), menuNote: "Worked out here: seats times 29." }, ...COLUMNS.slice(3)];
    options.menuItems = (c) => (c.key === "plan" ? [{ key: "only", label: "Show only this plan" }] : []);
    options.onMenu = (item, c) => ctx.onAction({ type: "menu", item, key: c.key });
    options.onHide = (key) => ctx.onAction({ type: "hide", key });
  }
  if (mode("totals")) options.columns = COLUMNS.map((c) => (c.key === "seats" ? { ...c, aggregate: "sum" as const } : c.key === "name" ? { ...c, aggregate: "count" as const } : c));
  if (mode("add")) {
    options.add = { placeholder: "New customer" };
    options.onAdd = async (text) => {
      await ctx.data.act("table.add", { name: text });
      rows = [...rows, { id: `n${rows.length}`, name: text, plan: "Starter", seats: 1, owner: "Priya", spoke: "Today" }];
      table.setRows(rows);
    };
  }
  if (mode("confirm")) {
    options.confirm = true;
    options.onConfirm = (c) => (ctx.onAction({ type: "confirmed", kind: c.kind, cells: c.cells }), true);
  }
  if (mode("hold")) options.onHold = (row, col) => ctx.onAction({ type: "hold", id: row.id, key: col.key });
  if (mode("face")) options.cell = (r, c) => (c.key === "owner" ? { face: textOf(r, "owner").toLowerCase(), faceName: textOf(r, "owner") } : null);
  if (mode("pages")) options.pageSize = 20;
  if (mode("typeahead")) options.typeAhead = true;
  if (mode("note")) options.note = (r, c) => (c.key === "owner" ? `${textOf(r, "owner")} keeps this row up to date.` : null);
  if (mode("gpages") && options.group) options.group = { ...options.group, pageSize: 3 };
  if (mode("marks")) options.cell = (r, c) => (c.key === "name" && r.id === "r1" ? { className: "edited", text: "Jordan", title: "Changed by Jordan today" } : null);
  if (mode("fill") || mode("confirm")) {
    options.onFill = async (target, from) => {
      const edits: EditRecord[] = [];
      target.rowIds.forEach((id, i) =>
        target.keys.forEach((key, j) => {
          const src = from.rowIds[i % from.rowIds.length];
          const sk = from.keys[j % from.keys.length];
          if (src !== undefined && sk !== undefined) edits.push(edit(id, key, textOf(rows.find((r) => r.id === src), sk)));
        }),
      );
      await write(edits);
    };
  }
  if (mode("paste") || mode("confirm")) {
    options.onPaste = async (at, matrix) => {
      const edits: EditRecord[] = [];
      at.rowIds.forEach((id, i) => at.keys.forEach((key, j) => edits.push(edit(id, key, matrix[i]?.[j] ?? ""))));
      await write(edits);
    };
  }
  const table: TableHandle = mountTable(host, options);
  const stop = mode("clash") ? ctx.data.watch("table.external", {}, (v) => { const e = v as { id: string; key: string; value: string; by: string } | null; if (e) table.external(e.id, e.key, e.value, e.by); }) : () => undefined;
  void ctx.data.get("table.demo", { n: mode("empty") ? 0 : n }).then((v) => {
    if (dead) return;
    rows = rowsOf(v);
    table.update({ rows, loading: mode("loading") });
  });
  return {
    update(next) {
      ctx = { ...ctx, ...next };
      host.dataset["theme"] = ctx.theme;
    },
    say(text) {
      const q = text.trim();
      table.update({ filter: q });
      return true;
    },
    hint: () => "Find in the table",
    unmount() {
      dead = true;
      stop();
      table.unmount();
    },
  };
}
