// What one mounted table keeps: its options, the columns that fit, the rows in order (grouped), where each thing stands, the current cell, the selection, the open editor and popover.
import { columnsFor, filterRows, sortRows, type Range } from "./columns.ts";
import { newHistory, type History } from "./history.ts";
import { buildLayout, type GroupInfo, type Layout } from "./layout.ts";
import type { CellBlock, SortSpec, TableColumn, TableOptions, TableRow } from "./types.ts";

export const HEAD_H = 36;

export interface EditState {
  rowId: string;
  key: string;
  value: string;
  error: string;
  busy: boolean;
  /** The cell's text when the edit began (and when the last outside change arrived): what "changed under me" is measured against. */
  base: string;
  /** Someone else changed this cell while it was open: who, and what it says now. */
  clash: { by: string; value: string; shown: string } | null;
  /** Typing has begun (a choice list narrows only then), and the highlighted choice. */
  typed: boolean;
  pick: number;
}

/** A rectangle by position, always with r0 <= r1 and c0 <= c1. */
export interface Block {
  r0: number;
  c0: number;
  r1: number;
  c1: number;
}
export interface Pos {
  r: number;
  c: number;
}

export interface Model {
  opts: TableOptions;
  /** Rows as the table holds them (a saved edit is patched in until the caller sends new rows). */
  rows: TableRow[];
  /** The rows in view order: filtered, sorted, grouped, folded groups left out. */
  shown: TableRow[];
  groups: GroupInfo[];
  collapsed: Set<string>;
  open: Set<string>;
  layout: Layout;
  cols: TableColumn[];
  width: number;
  /** With `fit`: the least width of each column in `cols`, worked out from what it holds. */
  fit?: number[] | undefined;
  viewH: number;
  sort: SortSpec | null;
  filter: string;
  /** The current cell, by position in `shown` and `cols`. */
  cur: Pos;
  edit: EditState | null;
  pop: { rowId: string; key: string } | null;
  /** The items drawn now, by position in `layout.items`. */
  range: Range;
  sel: Block | null;
  anchor: Pos | null;
  /** While the fill handle is dragged: the block it would write into. */
  fillTo: Block | null;
  hist: History;
  /** The checked rows, by id. */
  checked: Set<string>;
  /** Columns left out, by key. */
  hidden: Set<string>;
  /** The column whose menu is open, by position in `cols`. */
  menu: number | null;
  /** The rows shown so far when the caller asked for pages. */
  limit: number;
  /** The rows shown so far in each group that has a page size, by group value. */
  groupLimit: Map<string, number>;
  /** How many rows the filter and sort leave in all (more than `shown` while pages remain). */
  total: number;
  /** A fill or a paste waiting for a yes: the question and what the yes does. */
  ask: { text: string; yes(): void } | null;
  /** A cell has been pressed or moved to: the current cell is a real choice, not the default. */
  picked: boolean;
}

export function newModel(opts: TableOptions): Model {
  const m: Model = {
    opts,
    rows: [...opts.rows],
    shown: [],
    groups: [],
    collapsed: new Set(opts.collapsed ?? []),
    open: new Set(),
    layout: { items: [], tops: [], heights: [], total: 0, rowItem: [] },
    cols: [],
    width: 0,
    viewH: 0,
    sort: opts.sort ?? null,
    filter: opts.filter ?? "",
    cur: { r: 0, c: 0 },
    edit: null,
    pop: null,
    range: { start: 0, end: 0 },
    sel: null,
    anchor: null,
    fillTo: null,
    hist: newHistory(),
    checked: new Set(),
    hidden: new Set(opts.hidden ?? []),
    menu: null,
    limit: opts.pageSize ?? 0,
    groupLimit: new Map(),
    total: 0,
    ask: null,
    picked: false,
  };
  derive(m);
  return m;
}

const groupValue = (row: TableRow, key: string): string => {
  const v = row[key];
  return v == null ? "" : String(v);
};

/** Work out the columns that fit, the rows in view order, the groups, and where everything stands. */
export function derive(m: Model): void {
  m.cols = columnsFor(m.opts.columns.filter((c, i) => i === 0 || !m.hidden.has(c.key)), m.width);
  const local = m.opts.local !== false;
  const all = local ? sortRows(filterRows(m.rows, m.cols, m.filter), m.sort, m.cols) : [...m.rows];
  m.total = all.length;
  const list = m.limit > 0 ? all.slice(0, m.limit) : all;
  const g = m.opts.group;
  if (g) {
    const by = new Map<string, TableRow[]>();
    for (const r of list) {
      const v = groupValue(r, g.key);
      const at = by.get(v);
      if (at) at.push(r);
      else by.set(v, [r]);
    }
    const first = [...(g.order ?? [])].filter((v) => by.has(v));
    const order = [...first, ...[...by.keys()].filter((v) => !first.includes(v))];
    m.shown = [];
    m.groups = order.map((value) => {
      const all = by.get(value) ?? [];
      const collapsed = m.collapsed.has(value);
      const cap = g.pageSize ? (m.groupLimit.get(value) ?? g.pageSize) : all.length;
      const rows = all.slice(0, cap);
      const from = m.shown.length;
      if (!collapsed) m.shown.push(...rows);
      return { value, label: g.label ? g.label(value, all.length) : value || "Nothing set", count: all.length, collapsed, from, n: collapsed ? 0 : rows.length, hidden: collapsed ? 0 : all.length - rows.length };
    });
  } else {
    m.shown = list;
    m.groups = [];
  }
  const d = m.opts.detail;
  m.layout = buildLayout({
    rowH: rowHeight(m),
    count: m.shown.length,
    groups: m.groups,
    isOpen: (ri) => {
      const r = m.shown[ri];
      return !!r && m.open.has(r.id);
    },
    detail: (ri) => {
      const r = m.shown[ri];
      return r && d ? d.height(r) : null;
    },
    totals: m.cols.some((c) => c.aggregate !== undefined),
  });
  m.cur = { r: Math.min(m.cur.r, Math.max(0, m.shown.length - 1)), c: Math.min(m.cur.c, Math.max(0, m.cols.length - 1)) };
  if (m.sel && (m.sel.r1 >= m.shown.length || m.sel.c1 >= m.cols.length)) m.sel = null;
}

export const rowHeight = (m: Model): number => m.opts.rowHeight ?? 40;
export const CHECK_W = "36px";
/** The grid columns of a row: the check box column when there is one, then one track for each column that fits. */
export const template = (m: Model): string => (m.opts.checkable ? `${CHECK_W} ` : "") + m.cols.map((c, i) => (m.fit ? `minmax(${m.fit[i]}px,${m.fit[i]}fr)` : (c.width ?? "minmax(96px,1fr)"))).join(" ");

export function rowIndex(m: Model, id: string): number {
  return m.shown.findIndex((r) => r.id === id);
}
export function colIndex(m: Model, key: string): number {
  return m.cols.findIndex((c) => c.key === key);
}

export function blockOf(m: Model, b: Block): CellBlock {
  return {
    r0: b.r0,
    c0: b.c0,
    r1: b.r1,
    c1: b.c1,
    rowIds: m.shown.slice(b.r0, b.r1 + 1).map((r) => r.id),
    keys: m.cols.slice(b.c0, b.c1 + 1).map((c) => c.key),
  };
}
export function blockBetween(a: Pos, b: Pos): Block {
  return { r0: Math.min(a.r, b.r), c0: Math.min(a.c, b.c), r1: Math.max(a.r, b.r), c1: Math.max(a.c, b.c) };
}
export const inBlock = (b: Block | null, r: number, c: number): boolean => !!b && r >= b.r0 && r <= b.r1 && c >= b.c0 && c <= b.c1;
