// Moving values between cells: drag the fill handle (or Ctrl D, Ctrl R) to copy the selection into the cells next to it, paste a matrix from the clipboard, copy the selection as text.
// The table never writes the values itself: it tells the caller what block goes where, and the caller edits rows (and can record the edits for undo).
import { shownText } from "./draw.ts";
import type { Host } from "./host.ts";
import { blockOf, type Block, type Model, type Pos } from "./model.ts";
import type { PendingChange } from "./types.ts";
import { cellAt, paintSel, type Selection } from "./select.ts";

export interface Transfer {
  fillDown(e: MouseEvent): void;
  fillOver(e: MouseEvent): void;
  fillUp(): void;
  filling(): boolean;
  /** Ctrl D (down) or Ctrl R (right) on the selection. True when handled. */
  key(e: KeyboardEvent): boolean;
  paste(e: ClipboardEvent): void;
  copy(e: ClipboardEvent): void;
}

/** Clipboard text as a matrix: lines by tabs, the closing empty line dropped. */
export function parseMatrix(text: string): string[][] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines.map((l) => l.split("\t"));
}

/** The cells a fill drag over `pos` would write: the rows or columns beyond the source on the side the pointer went furthest. Null when the pointer is inside the source. */
export function fillTarget(from: Block, pos: Pos): Block | null {
  const dv = Math.max(pos.r - from.r1, from.r0 - pos.r, 0);
  const dh = Math.max(pos.c - from.c1, from.c0 - pos.c, 0);
  if (dv === 0 && dh === 0) return null;
  if (dv >= dh) return pos.r > from.r1 ? { r0: from.r1 + 1, r1: pos.r, c0: from.c0, c1: from.c1 } : { r0: pos.r, r1: from.r0 - 1, c0: from.c0, c1: from.c1 };
  return pos.c > from.c1 ? { c0: from.c1 + 1, c1: pos.c, r0: from.r0, r1: from.r1 } : { c0: pos.c, c1: from.c0 - 1, r0: from.r0, r1: from.r1 };
}

export function createTransfer(h: Host, sel: Selection, ask: (c: PendingChange, go: () => void) => void): Transfer {
  const m: Model = h.m;
  let from: Block | null = null;

  const fire = (target: Block, src: Block): void => {
    const f = m.opts.onFill;
    if (!f) return;
    const cells = (target.r1 - target.r0 + 1) * (target.c1 - target.c0 + 1);
    ask({ kind: "fill", cells, target: blockOf(m, target) }, () => void Promise.resolve(f(blockOf(m, target), blockOf(m, src))).catch((err: unknown) => m.opts.onError?.(err)));
    m.anchor = { r: Math.min(target.r0, src.r0), c: Math.min(target.c0, src.c0) };
    sel.set({ r0: Math.min(target.r0, src.r0), c0: Math.min(target.c0, src.c0), r1: Math.max(target.r1, src.r1), c1: Math.max(target.c1, src.c1) });
  };

  const fillDown = (e: MouseEvent): void => {
    if (!m.sel || !m.opts.onFill || e.button !== 0) return;
    from = { ...m.sel };
    m.fillTo = null;
    e.preventDefault();
  };
  const fillOver = (e: MouseEvent): void => {
    const at = cellAt(e.target);
    if (!from || !at) return;
    m.fillTo = fillTarget(from, at);
    paintSel(h.frame().body, m);
  };
  const fillUp = (): void => {
    if (!from) return;
    const src = from;
    const target = m.fillTo;
    from = null;
    m.fillTo = null;
    if (target) fire(target, src);
    else paintSel(h.frame().body, m);
    h.paint(true);
    h.focusCur();
  };

  const key = (e: KeyboardEvent): boolean => {
    if (!(e.ctrlKey || e.metaKey) || !m.sel || !m.opts.onFill) return false;
    const s = m.sel;
    const k = e.key.toLowerCase();
    if (k === "d" && s.r1 > s.r0) fire({ ...s, r0: s.r0 + 1 }, { ...s, r1: s.r0 });
    else if (k === "r" && s.c1 > s.c0) fire({ ...s, c0: s.c0 + 1 }, { ...s, c1: s.c0 });
    else return false;
    h.paint(true);
    h.focusCur();
    return true;
  };

  const paste = (e: ClipboardEvent): void => {
    const on = m.opts.onPaste;
    const t = e.target instanceof Element ? e.target : null;
    if (!on || !t || t.closest("input,select,textarea")) return;
    const text = e.clipboardData?.getData("text/plain") ?? "";
    const matrix = parseMatrix(text);
    if (!text || !m.shown.length || !m.cols.length) return;
    const start: Pos = m.sel ? { r: m.sel.r0, c: m.sel.c0 } : m.cur;
    const w = Math.max(...matrix.map((l) => l.length));
    const at: Block = { r0: start.r, c0: start.c, r1: Math.min(m.shown.length - 1, start.r + matrix.length - 1), c1: Math.min(m.cols.length - 1, start.c + w - 1) };
    e.preventDefault();
    const cells = (at.r1 - at.r0 + 1) * (at.c1 - at.c0 + 1);
    ask({ kind: "paste", cells, target: blockOf(m, at) }, () => void Promise.resolve(on(blockOf(m, at), matrix)).catch((err: unknown) => m.opts.onError?.(err)));
    m.anchor = { r: at.r0, c: at.c0 };
    sel.set(at);
  };

  const copy = (e: ClipboardEvent): void => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t || t.closest("input,select,textarea") || !e.clipboardData || !m.shown.length) return;
    const b: Block = m.sel ?? { r0: m.cur.r, c0: m.cur.c, r1: m.cur.r, c1: m.cur.c };
    const lines: string[] = [];
    for (let r = b.r0; r <= b.r1; r++) {
      const row = m.shown[r];
      if (!row) continue;
      lines.push(m.cols.slice(b.c0, b.c1 + 1).map((c) => shownText(c, row)).join("\t"));
    }
    e.clipboardData.setData("text/plain", lines.join("\n"));
    e.preventDefault();
  };

  return { fillDown, fillOver, fillUp, filling: () => from !== null, key, paste, copy };
}
