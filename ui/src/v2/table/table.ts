// The shared table: mountTable(el, options) draws one grid for any surface. Columns are chosen from the width, rows are windowed (only those in view are in the DOM, with groups and
// detail blocks of their own heights), a cell can be edited in place, a block of cells can be selected, filled, pasted into and undone, and a value can say where it came from.
// It reads no clock and makes no data call: everything goes through the options' callbacks.
import { cellButton, drawFrame, drawHead, drawPop, drawSum, drawWindow } from "./draw.ts";
import { createEditor } from "./edit.ts";
import { createExtras } from "./extras.ts";
import { fitWidths, holdWidth } from "./fit.ts";
import { createMenu } from "./hmenu.ts";
import { attachEvents } from "./events.ts";
import type { Host } from "./host.ts";
import { windowItems } from "./layout.ts";
import { blockBetween, blockOf, colIndex, derive, HEAD_H, newModel, rowHeight, rowIndex, type Block, type Model } from "./model.ts";
import { createSelection } from "./select.ts";
import { createTransfer } from "./transfer.ts";
import type { SortSpec, SourceContent, TableHandle, TableOptions } from "./types.ts";
import { shape } from "../shape.ts";

export function mountTable(host: HTMLElement, opts: TableOptions): TableHandle {
  const root = document.createElement("div");
  root.className = "v2-table";
  host.append(root);
  const m: Model = newModel(opts);
  let f = drawFrame(root, m);
  const ac = new AbortController();
  let dead = false;
  let frame = 0;

  const measure = (): void => {
    m.width = root.clientWidth;
    m.viewH = m.opts.height === "auto" ? 100000 : f.scroll.clientHeight || 600;
    root.classList.toggle("auto", m.opts.height === "auto");
  };
  const focusCur = (): void => cellButton(f.body, m.cur.r, m.cur.c)?.focus({ preventScroll: m.opts.height !== "auto" });
  const hadFocus = (): boolean => f.body.contains(document.activeElement);
  const focusEditor = (select: boolean): void => {
    const input = f.body.querySelector<HTMLInputElement | HTMLSelectElement>("[data-a=ed]");
    if (!input) return;
    input.focus({ preventScroll: true });
    if (input instanceof HTMLInputElement) {
      if (select) input.select();
      else input.setSelectionRange(input.value.length, input.value.length);
    }
  };

  const status = (): void => {
    const o = m.opts;
    const total = m.groups.length ? m.groups.reduce((n, g) => n + g.count, 0) : m.shown.length;
    const state = o.loading ? "loading" : m.rows.length === 0 ? "empty" : total === 0 ? "nomatch" : "ready";
    x.drawBar();
    x.drawMore();
    drawSum(f.sum, m);
    root.dataset["state"] = state;
    const outline = state === "loading" && o.loadingText === undefined;
    // drawn once, so a redraw while loading does not start its short wait again
    if (outline) {
      if (!f.msg.querySelector(".v2-shape")) f.msg.innerHTML = shape("rows", 5); // standard-ok: fixed markup
    } else f.msg.textContent = state === "loading" ? (o.loadingText ?? "") : state === "empty" ? (o.emptyText ?? "Nothing here yet.") : state === "nomatch" ? (o.noMatchText ?? "Nothing matches. Try a shorter word.") : "";
    f.count.textContent = state === "ready" || state === "nomatch" ? `${total} of ${m.rows.length}` : "";
    f.scroll.setAttribute("aria-rowcount", String(m.shown.length + 1));
    f.scroll.setAttribute("aria-busy", String(state === "loading"));
  };

  /** Draw the items in the window. Only when the window moved, unless forced. */
  const paint = (force: boolean): void => {
    const r = m.opts.loading ? { start: 0, end: 0 } : windowItems(m.layout, f.scroll.scrollTop, m.viewH - HEAD_H, rowHeight(m) * 6);
    if (!force && r.start === m.range.start && r.end === m.range.end) return;
    const focused = hadFocus();
    const editing = m.edit !== null && f.body.contains(document.activeElement) && document.activeElement?.getAttribute("data-a") === "ed";
    m.range = r;
    drawWindow(f.body, m);
    if (m.edit && (editing || m.edit.error)) focusEditor(false);
    else if (focused) focusCur();
  };
  const render = (): void => {
    if (dead) return;
    measure();
    derive(m);
    m.fit = m.opts.fit ? fitWidths(m, root) : undefined;
    holdWidth(m, [f.head, f.body, f.sum]);
    drawHead(f.head, m);
    status();
    paint(true);
  };
  const later = (): void => {
    if (frame || dead) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (dead) return;
      if (root.clientWidth !== m.width || (f.scroll.clientHeight || 600) !== m.viewH) render();
      else paint(false);
    });
  };

  const ensureVisible = (ri: number): void => {
    const it = m.layout.rowItem[ri];
    if (it === undefined) return;
    const top = m.layout.tops[it] ?? 0;
    const h = rowHeight(m);
    const view = m.viewH - HEAD_H;
    const s = f.scroll;
    if (top < s.scrollTop) s.scrollTop = top;
    else if (top + h > s.scrollTop + view) s.scrollTop = top + h - view;
  };

  const h: Host = {
    m,
    root,
    frame: () => f,
    dead: () => dead,
    paint,
    render,
    status,
    focusCur,
    focusEditor,
    closePop,
    emitSelect: () => m.opts.onSelect?.(m.sel ? blockOf(m, m.sel) : null),
    moveTo(r, c, extend = false) {
      if (!m.shown.length || !m.cols.length) return;
      const prev = m.cur;
      m.picked = true;
      m.cur = { r: Math.max(0, Math.min(m.shown.length - 1, r)), c: Math.max(0, Math.min(m.cols.length - 1, c)) };
      if (m.opts.selectable) {
        const a = extend ? (m.anchor ?? prev) : m.cur;
        m.anchor = a;
        sel.set(blockBetween(a, m.cur));
      }
      ensureVisible(m.cur.r);
      paint(true);
      focusCur();
    },
  };
  const edit = createEditor(h);
  const sel = createSelection(h);
  const x = createExtras(h);
  const tr = createTransfer(h, sel, x.ask);

  /* ---------- sort and find ---------- */
  const sortBy = (next: SortSpec | null, key: string): void => {
    m.sort = next;
    closePop();
    render();
    f.head.querySelector<HTMLElement>(`[data-c="${colIndex(m, key)}"]`)?.focus();
    m.opts.onSort?.(next);
  };
  const setSort = (key: string): void => {
    const cur = m.sort;
    sortBy(!cur || cur.key !== key ? { key, dir: 1 } : cur.dir === 1 ? { key, dir: -1 } : null, key);
  };
  const menu = createMenu(h, (key, dir) => sortBy({ key, dir }, key));

  /* ---------- groups and details ---------- */
  const toggleGroup = (value: string, to?: boolean): void => {
    const was = m.collapsed.has(value);
    const collapsed = to ?? !was;
    if (collapsed) m.collapsed.add(value);
    else m.collapsed.delete(value);
    render();
    m.opts.onGroup?.(value, collapsed);
  };
  const toggleDetail = (rowId: string, to?: boolean): void => {
    const row = m.rows.find((r) => r.id === rowId);
    if (!row || m.opts.detail?.height(row) == null) return;
    const open = to ?? !m.open.has(rowId);
    if (open) m.open.add(rowId);
    else m.open.delete(rowId);
    render();
    m.opts.onDetail?.(row, open);
  };

  /* ---------- the Source popover ---------- */
  function closePop(): void {
    if (!m.pop) return;
    m.pop = null;
    root.querySelector(".tb-pop")?.remove();
    focusCur();
    m.opts.onSourceClose?.();
  }
  const openSource = (content?: SourceContent): void => {
    const row = m.shown[m.cur.r];
    const col = m.cols[m.cur.c];
    const src = content ?? (row && col ? m.opts.source?.(row, col) : null);
    const cell = cellButton(f.body, m.cur.r, m.cur.c);
    if (!row || !col || !src || !cell) return;
    root.querySelector(".tb-pop")?.remove();
    m.pop = { rowId: row.id, key: col.key };
    const pop = drawPop(src.title ?? col.title, src, closePop);
    root.append(pop);
    const rr = root.getBoundingClientRect();
    const cr = cell.getBoundingClientRect();
    pop.style.top = `${Math.round(cr.bottom - rr.top + 4)}px`;
    pop.style.left = `${Math.round(Math.max(0, Math.min(cr.left - rr.left, rr.width - pop.offsetWidth - 8)))}px`;
    pop.focus({ preventScroll: true });
  };

  const activate = (): void => {
    const row = m.shown[m.cur.r];
    const col = m.cols[m.cur.c];
    if (!row || !col) return;
    if (col.editable && m.opts.onEdit) edit.start(null);
    else m.opts.onOpen?.(row);
  };

  attachEvents({
    h,
    edit,
    sel,
    tr,
    x,
    menu,
    signal: ac.signal,
    setSort,
    openSource,
    activate,
    toggleGroup: (v) => toggleGroup(v),
    toggleDetail: (id) => toggleDetail(id),
    refind: (text) => {
      m.filter = text;
      m.limit = m.opts.pageSize ?? 0;
      m.groupLimit.clear();
      f.scroll.scrollTop = 0;
      m.cur = { r: 0, c: m.cur.c };
      render();
      m.opts.onFilter?.(text);
    },
  });
  f.scroll.addEventListener("scroll", () => later(), { signal: ac.signal, passive: true });
  const ro = new ResizeObserver(() => later());
  ro.observe(root);

  render();
  // Widths are measured in the page font: measure again when it has arrived.
  if (m.opts.fit) void document.fonts?.ready.then(render);
  return {
    update(next) {
      if (dead) return;
      const rebuild = (next.find !== undefined && next.find !== m.opts.find) || (next.label !== undefined && next.label !== m.opts.label) || (next.selectable !== undefined && next.selectable !== m.opts.selectable) || (next.add !== undefined && next.add !== m.opts.add);
      m.opts = { ...m.opts, ...next };
      if (next.hidden) m.hidden = new Set(next.hidden);
      if (next.pageSize !== undefined) m.limit = next.pageSize;
      if (next.rows) {
        const before = m.rows;
        m.rows = [...next.rows];
        edit.reconcile(before);
      }
      if (next.sort !== undefined) m.sort = next.sort;
      if (next.filter !== undefined) m.filter = next.filter;
      if (next.collapsed) m.collapsed = new Set(next.collapsed);
      if (m.pop && !m.rows.some((r) => r.id === m.pop?.rowId)) closePop();
      if (m.edit && !m.rows.some((r) => r.id === m.edit?.rowId)) m.edit = null;
      if (rebuild) {
        m.pop = null;
        f = drawFrame(root, m);
        f.scroll.addEventListener("scroll", () => later(), { signal: ac.signal, passive: true });
      }
      render();
    },
    setRows(rows) {
      this.update({ rows });
    },
    openSource(rowId, key, content) {
      const r = rowIndex(m, rowId);
      const c = colIndex(m, key);
      if (r < 0 || c < 0) return false;
      m.cur = { r, c };
      paint(true);
      openSource(content);
      return m.pop !== null;
    },
    openMenu(key) {
      const c = colIndex(m, key);
      if (c < 0) return false;
      menu.open(c);
      return true;
    },
    startEdit(rowId, key, seed) {
      const r = rowIndex(m, rowId);
      const c = colIndex(m, key);
      if (r < 0 || c < 0) return false;
      m.cur = { r, c };
      paint(true);
      edit.start(seed);
      return m.edit !== null;
    },
    commit: () => edit.commit(null),
    focus: () => focusCur(),
    dismiss() {
      const open = m.edit;
      if (open && m.cols.find((c) => c.key === open.key)?.picks) {
        m.edit = null;
        paint(true);
      }
      if (m.pop) {
        m.pop = null;
        root.querySelector(".tb-pop")?.remove();
        m.opts.onSourceClose?.();
      }
      menu.close();
    },
    focusCell(rowId, key) {
      const r = rowIndex(m, rowId);
      const c = colIndex(m, key);
      if (r < 0 || c < 0) return false;
      h.moveTo(r, c);
      return true;
    },
    rendered: () => f.body.children.length,
    selection: () => (m.sel ? blockOf(m, m.sel) : null),
    select(b) {
      const block: Block | null = b && m.shown.length && m.cols.length ? { r0: Math.max(0, Math.min(b.r0, b.r1)), r1: Math.min(m.shown.length - 1, Math.max(b.r0, b.r1)), c0: Math.max(0, Math.min(b.c0, b.c1)), c1: Math.min(m.cols.length - 1, Math.max(b.c0, b.c1)) } : null;
      m.anchor = block ? { r: block.r0, c: block.c0 } : null;
      sel.set(block);
      paint(true);
    },
    toggleGroup,
    toggleDetail,
    checked: () => x.checkedIds(),
    check: (ids) => {
      m.checked.clear();
      x.setChecked(ids, true, false);
    },
    showMore: () => x.showMore(),
    record: (edits) => edit.record(edits),
    external: (rowId, key, value, by, shown) => edit.external(rowId, key, value, by, shown),
    undo: () => edit.undo(),
    redo: () => edit.redo(),
    unmount() {
      dead = true;
      ac.abort();
      ro.disconnect();
      cancelAnimationFrame(frame);
      root.remove();
    },
  };
}
