// What the data surface tells the shared table: the rows and columns for this state, and an answer for each thing the table asks (a typed value, a fill, a paste, where a value came from).
import { idsKey } from "./row-values.ts";
import { rowId } from "./writes.ts";
import { whoName } from "../../../../lib/who.ts";
import type { CellBlock, CellMark, SourceContent, TableColumn, TableHandle, TableOptions, TableRow } from "../table/index.ts";
import { labelOf } from "./field-cols.ts";
import { NAMES } from "./format.ts";
import type { Cell } from "./queries.ts";
import { NO_TABLE, type Scope } from "./scope.ts";
import type { Col, DRow, Op, Opts, Sp, TState, Table } from "./types.ts";

export interface GridParts {
  Z: Scope;
  o: Opts;
  id: string;
  s: TState;
  table(): TableHandle | null;
  colOf(k: string): Col | undefined;
  /** Draw the surface again from its state. */
  redo(): void;
}

const tid = (r: DRow): string => String(r._i);
/** A choice goes to the grid by its title, so the box that opens says what the cell said. */
const toRow = (r: DRow, cols: readonly Col[]): TableRow => ({ ...r, ...Object.fromEntries(cols.filter((c) => c.choices && r[c.k] != null).map((c) => [c.k, labelOf(c, r[c.k])])), id: tid(r) });

/** The rows the grid shows: one page of them (and the new ones last), or all of them when grouped. */
function gridRows(p: GridParts, all: DRow[], sp: Sp): DRow[] {
  const { s } = p;
  if (sp.g) return all;
  const fresh = s.fresh.size ? all.filter((r) => s.fresh.has(r._i)) : [];
  const base = fresh.length ? all.filter((r) => !s.fresh.has(r._i)) : all;
  return [...base.slice(0, s.shown), ...fresh];
}

function sourceContent(p: GridParts, r: DRow, x: Col): SourceContent {
  const { Z, o, id, s } = p;
  const v = Z.f.provOf(id, s, r, x);
  const actions: Array<{ label: string; run(): void }> = [];
  const main = v.main;
  if (main) actions.push({ label: main.label, run: () => o.onOpen(main.src) });
  actions.push({ label: "View history", run: () => o.onOpen(v.hist) });
  return { title: "Source", lines: v.lines, actions, ...(v.outside ? { outsideLine: 1 } : {}) };
}

/** The history of one value: each version, who made it and when, and a press to bring an older one back. */
function historyContent(p: GridParts, r: DRow, x: Col): SourceContent {
  const { Z, o, id, s } = p;
  const F = Z.f;
  const h = s.hist[`${r._i}:${x.k}`] ?? [{ v: r[x.k] as Cell, by: "src", at: "Before today" }];
  const list = h.slice().reverse();
  const shown = (v: Cell): string => F.cell(x, { ...r, [x.k]: v });
  return {
    title: `${x.t} for ${F.nameOf(id, r)}`,
    lines: list.map((en, j) => `${shown(en.v)}, ${F.who(en.by, id)}, ${en.at}${j === 0 ? " (now)" : ""}`),
    actions: list.slice(1).map((en, j) => ({
      label: `Bring back ${shown(en.v)}`,
      run: () => {
        const n = h.length - 2 - j;
        const was = s.rows[r._i];
        const back = h[n];
        if (was && back) F.applyOps(o, id, s, [{ i: r._i, k: x.k, old: was[x.k] as Cell, v: back.v }], `Brought back ${x.t} ${shown(back.v)} for ${F.nameOf(id, was)}.`);
        p.redo();
      },
    })),
  };
}

/** Set a block of cells to one typed value: the surface asks first ("Set Seats to 12 for 3 rows?") and writes when the person says yes. */
function fillBlock(p: GridParts, b: CellBlock, text: string, lead: Col): void {
  const { Z, id, s } = p;
  const F = Z.f;
  const ops: Op[] = [];
  let skipped = 0;
  for (const rid of b.rowIds) {
    for (const k of b.keys) {
      const col = p.colOf(k);
      const i = Number(rid);
      if (!col || F.lockMsg(id, col)) {
        skipped++;
        continue;
      }
      const rs = F.resolve(id, s, col, text, { typed: true, val: text, dd: null, orig: "" });
      if (!rs.ok) {
        skipped++;
        continue;
      }
      const was = s.rows[i]?.[col.k] as Cell;
      if (String(was) !== String(rs.v)) ops.push({ i, k: col.k, old: was, v: rs.v });
    }
  }
  const rs = F.resolve(id, s, lead, text, { typed: true, val: text, dd: null, orig: "" });
  const shown = rs.ok ? F.cell(lead, { [lead.k]: rs.v }) : text;
  const one = b.keys.length === 1;
  const n = ops.length;
  const rowsN = b.rowIds.length;
  s.fill = n
    ? {
        ops,
        text: one ? `Set ${lead.t} to ${shown} for ${rowsN.toLocaleString("en-US")} rows?` : `Set ${n.toLocaleString("en-US")} cells to ${shown}?`,
        done: one ? `Set ${lead.t} to ${shown} for ${rowsN.toLocaleString("en-US")} rows.` : `Set ${n.toLocaleString("en-US")} cells to ${shown}.`,
        skipped,
      }
    : null;
}


/** A link cell: the records it may hold, the ones it holds, and what a tick does. */
function picksOfCell(p: GridParts, x: Col, rowOf: (row: TableRow) => DRow | undefined): NonNullable<TableColumn["picks"]> {
  const { Z, o, id, s } = p;
  return {
    all: (x.pick ?? []).map((c) => ({ id: c.key, label: c.title })),
    of: (row) => String(rowOf(row)?.[idsKey(x.k)] ?? "").split(" ").filter(Boolean),
    toggle: (row, toId, on) => {
      const r = rowOf(row);
      if (!r) return;
      Z.f.link(s, r._i, x.k, toId, on);
      Z.f.act(o, { type: "link", id, row: r._i, key: x.k, toId, unlink: !on });
      p.redo();
    },
  };
}
export function gridOptions(p: GridParts): TableOptions {
  const { Z, o, id, s } = p;
  const F = Z.f;
  const tb: Table = Z.TABLES[id] ?? NO_TABLE;
  const sp = F.SP(s);
  const cols = F.effCols(id, s);
  s.cols = cols;
  const rows = gridRows(p, F.view(id, s), sp);
  s.order = rows.map((r) => r._i);
  const byId = new Map(rows.map((r) => [tid(r), r]));
  const expand = !!tb.expand;
  const rowOf = (row: TableRow): DRow | undefined => s.rows[Number(row.id)];

  const columns: TableColumn[] = cols.map((x): TableColumn => {
    const kd = F.kindOf(x);
    const choice = kd === "choice" || kd === "person";
    const how = x.val && x.formula ? `. ${x.formula} Made by ${NAMES[x.by ?? ""] ?? ""}.` : "";
    const linking = !!x.to && !expand && !tb.readonly;
    return {
      key: x.k,
      title: x.t,
      width: x.w,
      min: 1,
      drop: 1,
      kind: x.num ? "number" : choice ? "choice" : "text",
      editable: linking || (!expand && !F.lockMsg(id, x) && !x.val),
      ...(linking ? { picks: picksOfCell(p, x, rowOf) } : {}),
      ...(choice ? { choices: F.choicesOf(s, x) } : {}),
      format: (_v, row) => {
        const r = byId.get(row.id);
        return r ? F.cell(x, r) : "";
      },
      ...(F.colSource(id, x) ? { menuNote: `Source: ${F.colSource(id, x)}${how}` } : {}),
    };
  });

  /** A typed value: what it means for this column, or the plain reason it does not fit. A block of cells selected means "set them all". */
  const onEdit = async (row: TableRow, col: TableColumn, value: string): Promise<void> => {
    const x = p.colOf(col.key);
    const r = rowOf(row);
    if (!x || !r) return;
    // a link is ticked from its list, never typed or pasted
    if (x.to) throw new Error(F.lockMsg(id, x));
    const res = F.resolve(id, s, x, value, { typed: true, val: value, dd: null, orig: F.curText(x, r) });
    if (!res.ok) throw new Error(res.msg);
    const b = p.table()?.selection();
    if (b && (b.rowIds.length > 1 || b.keys.length > 1) && b.rowIds.includes(row.id) && b.keys.includes(col.key)) {
      fillBlock(p, b, value, x);
      p.redo();
      return;
    }
    const old = r[x.k] as Cell;
    if (String(res.v) === String(old)) return;
    F.applyOps(o, id, s, [{ i: r._i, k: x.k, old, v: res.v }], "");
    p.redo();
  };

  /** A fill (the handle, Ctrl D, Ctrl R): the source cells repeat over the target; the surface asks before it writes. */
  const onFill = (target: CellBlock, from: CellBlock): void => {
    const ops: Op[] = [];
    let skipped = 0;
    target.rowIds.forEach((rid, i) =>
      target.keys.forEach((k, j) => {
        const col = p.colOf(k);
        const src = s.rows[Number(from.rowIds[i % from.rowIds.length])];
        const sc = p.colOf(from.keys[j % from.keys.length] ?? "");
        const r = s.rows[Number(rid)];
        if (!col || !src || !sc || !r || F.lockMsg(id, col)) return void skipped++;
        const text = F.curText(sc, src);
        const rs = F.resolve(id, s, col, text, { typed: true, val: text, dd: null, orig: "" });
        if (!rs.ok) return void skipped++;
        if (String(r[col.k]) !== String(rs.v)) ops.push({ i: r._i, k: col.k, old: r[col.k] as Cell, v: rs.v });
      }),
    );
    const n = ops.length;
    s.fill = n ? { ops, text: `Set ${n.toLocaleString("en-US")} ${n === 1 ? "cell" : "cells"}?`, done: `Set ${n.toLocaleString("en-US")} ${n === 1 ? "cell" : "cells"}.`, skipped } : null;
    p.redo();
  };

  const onPaste = (at: CellBlock, matrix: string[][]): void => {
    F.doPaste(o, id, s, matrix.map((l) => l.join("\t")).join("\n"), at.r0, at.c0);
    p.redo();
  };

  const mark = (row: TableRow, col: TableColumn): CellMark | null => {
    const r = rowOf(row);
    const x = p.colOf(col.key);
    if (!r || !x) return null;
    const ag = s.ag[`${r._i}:${x.k}`];
    const lock = x.to ? "" : F.lockMsg(id, x);
    const cls = [x.drawn && x.k === "status" && r[x.k] !== "Paid" ? "hot" : "", x.val ? "fx" : "", ag ? "ag" : ""].filter(Boolean).join(" ");
    const title = lock || (ag ? `${whoName(ag.by, NAMES[ag.by])}, ${ag.at}` : "");
    if (!cls && !title && !ag) return null;
    return { ...(cls ? { className: cls } : {}), ...(title ? { title } : {}), ...(ag ? { face: ag.by, faceName: whoName(ag.by, NAMES[ag.by]) } : {}) };
  };

  const opts: TableOptions = {
    label: tb.name || "Table",
    columns,
    rows: rows.map((r) => toRow(r, cols)),
    local: false,
    height: "auto",
    pressToEdit: true,
    checkable: true,
    fit: true,
    bulkBar: false,
    headerMenu: F.isTableKind(s),
    hidden: (s.hidden ?? []).map((h) => h.k),
    // the add button stands at the end of the header
    ...(F.isTableKind(s) ? { headEnd: 28 } : {}),
    selectable: !expand,
    sort: { key: s.sort[0], dir: s.sort[1] > 0 ? 1 : -1 },
    emptyText: s.rows.length ? "Nothing matches. Try a shorter word." : "Nothing here yet.",
    noMatchText: "Nothing matches. Try a shorter word.",
    cell: mark,
    typeAhead: true,
    note: (row, col) => {
      const x = p.colOf(col.key);
      return x ? (x.to ? "" : F.lockMsg(id, x)) || (x.outside ? "Written by someone outside. Shown as text." : null) : null;
    },
    menuItems: (col) => {
      const x = p.colOf(col.key);
      return [...(x?.ty === "enum" ? [{ key: "group", label: `Group by ${x.t}` }] : []), ...(x?.val ? [{ key: "fx", label: "How this is worked out" }] : []), ...F.columnItems(id, s, col.key)];
    },
    onMenu: (item, col) => {
      if (item === "group") F.tableSpec(s).g = F.SP(s).g === col.key ? "" : col.key;
      else if (item === "fx") s.fx = s.fx === col.key ? "" : col.key;
      else if (item.startsWith("col")) void F.columnMenu(id, s, item, col.key);
      p.redo();
    },
    onHide: (k) => {
      s.hidden = [...(s.hidden ?? []), { k, t: p.colOf(k)?.t ?? k }];
      p.redo();
    },
    onSort: (sort) => {
      s.sort = sort ? [sort.key, sort.dir] : [tb.sort[0], tb.sort[1]];
      s.shown = 40;
      p.redo();
    },
    onCheck: (ids) => {
      s.sel = new Set(ids.map(Number));
      s.askDel = false;
      p.redo();
    },
    onEdit,
    onFill,
    onPaste,
    source: (row, col) => {
      const r = rowOf(row);
      const x = p.colOf(col.key);
      if (!r || !x) return null;
      s.prov = { i: r._i, k: x.k };
      F.askSource(o, id, s);
      return sourceContent(p, r, x);
    },
    onSourceClose: () => {
      s.prov = null;
    },
    onHold: (row, col) => {
      const r = rowOf(row);
      const x = p.colOf(col.key);
      if (r && x) p.table()?.openSource(row.id, col.key, historyContent(p, r, x));
    },
  };
  if (sp.g) {
    const gc = F.colsOf(id, sp).find((x) => x.k === sp.g);
    const keys = (gc ? F.distinct(s, gc) : []).filter((k) => rows.some((r) => String(r[sp.g]) === k));
    const tc = F.colsOf(id, sp).find((x) => x.k === s.tot[1]);
    opts.group = {
      key: sp.g,
      pageSize: 8,
      order: keys,
      label: (v) => {
        const total = s.tot[0] === "count" || !tc ? "" : `, ${tc.t} ${F.aggOf(id, s, rows.filter((r) => String(r[sp.g]) === v), tc)}`;
        return `${gc ? F.cell(gc, { [gc.k]: v }) : v}${total}`;
      },
    };
    opts.collapsed = keys.filter((k) => s.gcol[`${sp.g}:${k}`]);
    opts.onGroup = (v, collapsed) => {
      s.gcol[`${sp.g}:${v}`] = collapsed;
    };
  }
  if (expand) {
    opts.detail = {
      height: () => 120,
      render: (into, row) => {
        const r = rowOf(row);
        if (!r) return;
        const ask = document.createElement("button");
        ask.type = "button";
        ask.className = "dt-sec sm";
        ask.dataset["a"] = "dask";
        ask.dataset["i"] = String(r._i);
        ask.textContent = "Ask to remove";
        ask.addEventListener("click", () => F.askRemove(o, id, s, r._i));
        const note = document.createElement("span");
        note.textContent = " Removing someone needs a person.";
        const why = document.createElement("p");
        why.textContent = tb.detail?.(r) ?? "";
        into.append(why);
        if (Z.v.ctx.askAgent) into.append(ask, note);
      },
    };
    opts.onOpen = (row) => p.table()?.toggleDetail(row.id);
  } else if (!tb.notes) {
    // each row of a list has a page of its own, named "list~row"
    opts.openArrow = true;
    opts.onOpen = (row) => {
      const r = rowOf(row);
      if (r)
        void rowId(r, String(row.id)).then((rid) => {
          if (rid !== undefined) o.onOpen({ kind: "data", id: `${id}~${rid}` });
        });
    };
  }
  if (tb.newRow && !sp.g && !sp.f.length) {
    opts.add = { placeholder: tb.newPh ?? "New row" };
    opts.onAdd = (name) => {
      const i = F.addRow(id, s, name);
      s.fsave = { text: `Added ${name}. ${F.saveText(id, s)}`, undo: { ops: [], added: [i] } };
      F.act(o, { type: "add-row", id, row: i, name });
      p.redo();
    };
  }
  return opts;
}

/** The first time a table is drawn, a start token may ask for a state (an open menu, an edit with its error, a history): show it. */
export function startGrid(p: GridParts): void {
  const { s } = p;
  const t = p.table();
  if (!t) return;
  if (s.hm) {
    t.openMenu(s.hm);
    s.hm = null;
  }
  const e = s.edit;
  if (e && !e.card) {
    const r = s.rows[e.i];
    if (r && t.startEdit(tid(r), e.k, e.typed ? e.val : null) && e.err) void t.commit();
    s.edit = null;
  }
  const b = s.blk;
  if (b && (b.r1 > b.r0 || b.c1 > b.c0)) t.select({ r0: b.r0, c0: b.c0, r1: b.r1, c1: b.c1 });
  else if (s.cur && !s.prov) {
    const r = s.rows[s.cur.i];
    const k = (s.cols ?? [])[s.cur.c]?.k;
    if (r && k) t.focusCell(tid(r), k);
  }
  const ho = s.histOpen;
  if (ho) {
    const r = s.rows[ho.i];
    const x = p.colOf(ho.k);
    if (r && x) t.openSource(tid(r), x.k, historyContent(p, r, x));
    s.histOpen = null;
  }
  reopenGrid(p);
}

/** After each draw: a Source popover that is open stays open, with the newest words (what was asked for may have arrived). */
export function reopenGrid(p: GridParts): void {
  const { s } = p;
  if (!s.prov) return;
  const r = s.rows[s.prov.i];
  const x = p.colOf(s.prov.k);
  if (r && x) p.table()?.openSource(tid(r), x.k, sourceContent(p, r, x));
}
