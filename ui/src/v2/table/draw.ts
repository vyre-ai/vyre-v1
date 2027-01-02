// The table's DOM, built with createElement and textContent only: a value from outside never becomes markup.
import { face } from "../faces/index.ts";
import { drawChoiceEditor } from "./choice.ts";
import { drawClash } from "./clash.ts";
import { aggregateOf, cellValue } from "./columns.ts";
import { inBlock, rowHeight, template, type Model } from "./model.ts";
import type { Cell, SourceContent, TableColumn, TableRow } from "./types.ts";

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export const shownText = (c: TableColumn, row: TableRow): string => {
  const v: Cell = cellValue(c, row);
  return c.format ? c.format(v, row) : v == null ? "" : String(v);
};

/** The skeleton: header, the tall body the rows stand in, a message line, a count line, and a place for the popover. */
export interface FrameParts {
  scroll: HTMLElement;
  head: HTMLElement;
  body: HTMLElement;
  msg: HTMLElement;
  count: HTMLElement;
  find: HTMLInputElement | null;
  /** Above the grid: the bulk bar and the question before a fill or paste. */
  bar: HTMLElement;
  /** The Show more line. */
  more: HTMLElement;
  /** The new row line, when asked for. */
  add: HTMLInputElement | null;
  /** The totals under the grid when rows are not grouped. */
  sum: HTMLElement;
}

export function drawFrame(root: HTMLElement, m: Model): FrameParts {
  root.replaceChildren();
  let find: HTMLInputElement | null = null;
  if (m.opts.find) {
    const label = el("label", "tb-find");
    label.append(el("span", "tb-find-l", "Find"));
    find = el("input", "tb-find-i");
    find.type = "text";
    find.autocomplete = "off";
    find.spellcheck = false;
    find.setAttribute("aria-label", `Find in ${m.opts.label}`);
    label.append(find);
    root.append(label);
  }
  const scroll = el("div", "tb-scroll");
  const head = el("div", "tb-head");
  head.setAttribute("role", "row");
  const body = el("div", "tb-body");
  body.setAttribute("role", "rowgroup");
  scroll.setAttribute("role", "grid");
  scroll.setAttribute("aria-label", m.opts.label);
  if (m.opts.selectable) scroll.setAttribute("aria-multiselectable", "true");
  const sum = el("div", "tb-sum");
  sum.setAttribute("role", "row");
  scroll.append(head, body, sum);
  const bar = el("div", "tb-bar");
  const msg = el("p", "tb-msg");
  msg.setAttribute("role", "status");
  const more = el("div", "tb-more");
  let add: HTMLInputElement | null = null;
  const addLine = el("label", "tb-add");
  if (m.opts.add && m.opts.onAdd) {
    add = el("input", "tb-add-i");
    add.type = "text";
    add.autocomplete = "off";
    add.spellcheck = false;
    add.placeholder = m.opts.add.placeholder ?? "New row";
    add.setAttribute("aria-label", m.opts.add.placeholder ?? "New row");
    addLine.append(add);
  }
  const count = el("div", "tb-foot");
  count.setAttribute("aria-live", "polite");
  root.append(bar, scroll, msg, more);
  if (add) root.append(addLine);
  root.append(count);
  return { scroll, head, body, msg, count, find, bar, more, add, sum };
}

/** The totals line under the grid, for columns that have an aggregate, over all the rows the filter leaves. */
export function drawSum(sum: HTMLElement, m: Model): void {
  const any = m.cols.some((c) => c.aggregate !== undefined);
  sum.hidden = !any || m.groups.length > 0 || m.opts.loading === true || m.shown.length === 0;
  if (sum.hidden) return;
  sum.style.gridTemplateColumns = template(m);
  sum.replaceChildren(...totalCells(m, m.shown));
}

function totalCells(m: Model, rows: readonly TableRow[]): HTMLElement[] {
  const out: HTMLElement[] = m.opts.checkable ? [el("div", "tb-td")] : [];
  m.cols.forEach((c, i) => {
    const t = c.aggregate ? aggregateOf(c, rows) : i === 0 ? "Total" : "";
    out.push(el("div", `tb-td tb-tot${c.kind === "number" ? " n" : ""}`, t));
  });
  return out;
}

export function drawHead(head: HTMLElement, m: Model): void {
  head.style.gridTemplateColumns = template(m);
  const lead: HTMLElement[] = [];
  if (m.opts.checkable) {
    const cell = el("div", "tb-hc tb-ckc");
    cell.setAttribute("role", "columnheader");
    const box = el("input", "tb-ck");
    box.type = "checkbox";
    box.dataset["a"] = "checkall";
    box.setAttribute("aria-label", "Select all rows");
    box.checked = m.shown.length > 0 && m.shown.every((r) => m.checked.has(r.id));
    cell.append(box);
    lead.push(cell);
  }
  head.replaceChildren(
    ...lead,
    ...m.cols.map((c, ci) => {
      const on = m.sort?.key === c.key;
      const cell = el("div", `tb-hc${c.kind === "number" ? " n" : ""}`);
      cell.setAttribute("role", "columnheader");
      cell.setAttribute("aria-sort", on ? (m.sort?.dir === 1 ? "ascending" : "descending") : "none");
      const b = el("button", `tb-th${on ? " on" : ""}`);
      b.type = "button";
      b.dataset["c"] = String(ci);
      b.dataset["a"] = "sort";
      b.append(el("span", "tb-tt", c.title), el("span", `tb-ar${on && m.sort?.dir === -1 ? " dn" : ""}`, on ? "↑" : ""));
      cell.append(b);
      if (m.opts.headerMenu) {
        const mb = el("button", `tb-hm${m.menu === ci ? " on" : ""}`);
        mb.type = "button";
        mb.dataset["a"] = "hmenu";
        mb.dataset["c"] = String(ci);
        mb.setAttribute("aria-haspopup", "menu");
        mb.setAttribute("aria-expanded", String(m.menu === ci));
        mb.setAttribute("aria-label", `Menu for ${c.title}`);
        mb.title = `Menu for ${c.title}`;
        cell.append(mb);
      }
      return cell;
    }),
  );
}

const safeClass = (s: string): string => s.replace(/[^a-zA-Z0-9_ -]/g, "").trim();

function drawEditor(m: Model, row: TableRow, col: TableColumn, cell: HTMLElement): void {
  const ed = m.edit;
  if (!ed) return;
  cell.classList.add("ed");
  let input: HTMLInputElement | HTMLSelectElement;
  if (col.picks || (col.kind === "choice" && col.choices && m.opts.typeAhead)) {
    input = drawChoiceEditor(col, ed, cell, row);
  } else if (col.kind === "choice" && col.choices) {
    const s = el("select", "tb-ed");
    for (const ch of col.choices) {
      const o = el("option", "", ch);
      o.value = ch;
      s.append(o);
    }
    s.value = ed.value;
    input = s;
  } else {
    const i = el("input", "tb-ed");
    i.type = "text";
    i.value = ed.value;
    i.autocomplete = "off";
    i.spellcheck = false;
    input = i;
  }
  input.dataset["a"] = "ed";
  input.setAttribute("aria-label", `${col.title}, ${shownText(col, row) || "empty"}`);
  if (ed.busy) input.disabled = true;
  if (!input.parentElement) cell.append(input);
  if (ed.error) {
    const err = el("span", "tb-err", ed.error);
    err.setAttribute("role", "alert");
    cell.append(err);
  }
  const clash = drawClash(ed);
  if (clash) cell.append(clash);
}

function drawCell(m: Model, row: TableRow, ri: number, col: TableColumn, ci: number): HTMLElement {
  const mark = m.opts.cell?.(row, col) ?? null;
  const cls = ["tb-td"];
  if (col.kind === "number") cls.push("n");
  if (m.picked && m.cur.r === ri && m.cur.c === ci) cls.push("cur");
  if (inBlock(m.sel, ri, ci)) cls.push("sel");
  if (inBlock(m.fillTo, ri, ci)) cls.push("fillt");
  if (mark?.className) cls.push(safeClass(mark.className));
  const cell = el("div", cls.join(" "));
  cell.setAttribute("role", "gridcell");
  if (m.edit && m.edit.rowId === row.id && m.edit.key === col.key) {
    drawEditor(m, row, col, cell);
    return cell;
  }
  const b = el("button", "tb-c", shownText(col, row));
  b.type = "button";
  b.dataset["r"] = String(ri);
  b.dataset["c"] = String(ci);
  b.dataset["a"] = "cell";
  b.tabIndex = m.cur.r === ri && m.cur.c === ci ? 0 : -1;
  if (mark?.title) b.title = mark.title;
  if (ci === 0 && m.opts.detail && m.opts.detail.height(row) !== null) {
    const open = m.open.has(row.id);
    const x = el("button", `tb-dx${open ? " open" : ""}`);
    x.type = "button";
    x.dataset["a"] = "detail";
    x.dataset["r"] = String(ri);
    x.setAttribute("aria-expanded", String(open));
    x.setAttribute("aria-label", open ? "Hide the details" : "Show the details");
    x.title = open ? "Hide the details" : "Show the details";
    x.tabIndex = -1;
    cell.append(x);
  }
  if (ci === 0 && m.opts.openArrow) {
    const o = el("button", "tb-open", "\u2197");
    o.type = "button";
    o.dataset["a"] = "open";
    o.dataset["r"] = String(ri);
    o.setAttribute("aria-label", `Open ${shownText(col, row) || "this row"}`);
    o.title = "Open";
    o.tabIndex = -1;
    cell.append(o);
  }
  if (mark?.face) {
    const f = el("span", "tb-fc");
    face(f, mark.face, 20, mark.faceName ? { name: mark.faceName } : {});
    cell.append(f);
  }
  cell.append(b);
  if (mark?.text) cell.append(el("span", "tb-ov", mark.text));
  if (m.picked && m.cur.r === ri && m.cur.c === ci) {
    const note = m.opts.note?.(row, col);
    if (note) {
      const n = el("span", "tb-note", note);
      n.setAttribute("role", "note");
      cell.append(n);
    }
  }
  if (m.opts.onFill && m.sel && m.sel.r1 === ri && m.sel.c1 === ci) cell.append(fillHandle());
  return cell;
}

export function fillHandle(): HTMLElement {
  const h = el("button", "tb-fh");
  h.type = "button";
  h.dataset["a"] = "fill";
  h.tabIndex = -1;
  h.setAttribute("aria-label", "Fill the cells next to the selection with it");
  h.title = "Fill";
  return h;
}

function drawRow(m: Model, ri: number, top: number): HTMLElement {
  const row = m.shown[ri];
  const r = el("div", "tb-tr");
  r.setAttribute("role", "row");
  r.setAttribute("aria-rowindex", String(ri + 2));
  if (!row) return r;
  r.dataset["id"] = row.id;
  r.style.top = `${top}px`;
  r.style.height = `${rowHeight(m)}px`;
  r.style.gridTemplateColumns = template(m);
  if (m.opts.checkable) {
    const cc = el("div", "tb-td tb-ckc");
    cc.setAttribute("role", "gridcell");
    const box = el("input", "tb-ck");
    box.type = "checkbox";
    box.dataset["a"] = "check";
    box.dataset["id"] = row.id;
    box.checked = m.checked.has(row.id);
    box.setAttribute("aria-label", `Select ${m.cols[0] ? shownText(m.cols[0], row) || "row" : "row"}`);
    cc.append(box);
    r.append(cc);
  }
  if (m.checked.has(row.id)) r.classList.add("checked");
  m.cols.forEach((c, ci) => r.append(drawCell(m, row, ri, c, ci)));
  return r;
}

function drawTotal(m: Model, gi: number, top: number): HTMLElement {
  const g = m.groups[gi];
  const r = el("div", "tb-tr tb-gtot");
  r.setAttribute("role", "row");
  r.style.top = `${top}px`;
  r.style.height = `${rowHeight(m)}px`;
  r.style.gridTemplateColumns = template(m);
  if (g) r.append(...totalCells(m, m.shown.slice(g.from, g.from + g.n)));
  return r;
}

function drawGroup(m: Model, gi: number, top: number): HTMLElement {
  const g = m.groups[gi];
  const r = el("div", "tb-gh");
  r.setAttribute("role", "row");
  r.style.top = `${top}px`;
  r.style.height = `${rowHeight(m)}px`;
  if (!g) return r;
  const b = el("button", `tb-gt${g.collapsed ? "" : " open"}`);
  b.type = "button";
  b.dataset["a"] = "group";
  b.dataset["g"] = String(gi);
  b.setAttribute("aria-expanded", String(!g.collapsed));
  b.append(el("span", "tb-gx"), el("span", "tb-gl", g.label), el("span", "tb-gn", String(g.count)));
  r.append(b);
  return r;
}

/** The "Show N more" line inside a group that has a page size. */
function drawGroupMore(m: Model, gi: number, top: number): HTMLElement {
  const g = m.groups[gi];
  const r = el("div", "tb-gm");
  r.setAttribute("role", "row");
  r.style.top = `${top}px`;
  r.style.height = `${rowHeight(m)}px`;
  if (!g) return r;
  const b = el("button", "tb-pb", `Show ${Math.min(g.hidden, m.opts.group?.pageSize ?? g.hidden)} more`);
  b.type = "button";
  b.dataset["a"] = "gmore";
  b.dataset["g"] = String(gi);
  r.append(b);
  return r;
}

function drawDetail(m: Model, ri: number, top: number, h: number): HTMLElement {
  const d = el("div", "tb-dr");
  d.setAttribute("role", "row");
  d.style.top = `${top}px`;
  d.style.height = `${h}px`;
  const row = m.shown[ri];
  const box = el("div", "tb-db");
  box.setAttribute("role", "gridcell");
  if (row && m.opts.detail) m.opts.detail.render(box, row);
  d.append(box);
  return d;
}

/** Draw the items of the current window into the body. */
export function drawWindow(body: HTMLElement, m: Model): void {
  body.style.height = `${m.opts.loading ? 0 : m.layout.total}px`;
  const out: HTMLElement[] = [];
  const l = m.layout;
  for (let i = m.range.start; i < m.range.end; i++) {
    const it = l.items[i];
    const top = l.tops[i] ?? 0;
    if (!it) continue;
    if (it.k === "row") out.push(drawRow(m, it.ri, top));
    else if (it.k === "group") out.push(drawGroup(m, it.g, top));
    else if (it.k === "total") out.push(drawTotal(m, it.g, top));
    else if (it.k === "more") out.push(drawGroupMore(m, it.g, top));
    else out.push(drawDetail(m, it.ri, top, l.heights[i] ?? 0));
  }
  body.replaceChildren(...out);
}

export function cellButton(body: HTMLElement, ri: number, ci: number): HTMLElement | null {
  return body.querySelector<HTMLElement>(`.tb-c[data-r="${ri}"][data-c="${ci}"]`);
}

/** The Source popover: title, lines as text, one optional action, and a way to close it. */
export function drawPop(title: string, src: SourceContent, onClose: () => void): HTMLElement {
  const p = el("div", "tb-pop");
  p.setAttribute("role", "dialog");
  p.setAttribute("data-closes", "");
  p.setAttribute("aria-label", title || "Source");
  p.tabIndex = -1;
  p.append(el("b", "tb-pt", title || "Source"));
  src.lines.forEach((l, i) => p.append(el("p", src.outsideLine === i ? "tb-pl out" : "tb-pl", l)));
  const row = el("div", "tb-pa");
  for (const action of [...(src.action ? [src.action] : []), ...(src.actions ?? [])]) {
    const a = el("button", "tb-pb", action.label);
    a.type = "button";
    a.addEventListener("click", action.run);
    row.append(a);
  }
  const x = el("button", "tb-pb", "Close");
  x.setAttribute("data-shut", "");
  x.type = "button";
  x.title = "Close";
  x.setAttribute("aria-label", "Close");
  x.addEventListener("click", onClose);
  row.append(x);
  p.append(row);
  return p;
}
