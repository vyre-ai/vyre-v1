// Selection blocks: a rectangle of cells by mouse (press and drag, shift press) and by keyboard (shift with the arrows, Ctrl A). Drawn by toggling classes, not by drawing the rows again.
import { fillHandle } from "./draw.ts";
import type { Host } from "./host.ts";
import { blockBetween, inBlock, type Block, type Model, type Pos } from "./model.ts";

export interface Selection {
  /** Set the block, paint it, tell the caller. */
  set(b: Block | null): void;
  down(e: MouseEvent): void;
  over(e: MouseEvent): void;
  up(): void;
  dragging(): boolean;
  /** A key that belongs to the selection: Ctrl A, Escape. True when handled. */
  key(e: KeyboardEvent): boolean;
}

export function cellAt(t: EventTarget | null): Pos | null {
  const b = t instanceof Element ? t.closest<HTMLElement>("[data-a=cell]") : null;
  return b ? { r: Number(b.dataset["r"]), c: Number(b.dataset["c"]) } : null;
}

const same = (a: Block | null, b: Block | null): boolean => a === b || (!!a && !!b && a.r0 === b.r0 && a.c0 === b.c0 && a.r1 === b.r1 && a.c1 === b.c1);

/** Put the selection and fill-target marks on the cells already drawn, and the fill handle on the corner. */
export function paintSel(body: HTMLElement, m: Model): void {
  body.querySelectorAll(".tb-fh").forEach((x) => x.remove());
  body.querySelectorAll<HTMLElement>(".tb-c").forEach((b) => {
    const r = Number(b.dataset["r"]);
    const c = Number(b.dataset["c"]);
    const cell = b.parentElement;
    if (!cell) return;
    cell.classList.toggle("sel", inBlock(m.sel, r, c));
    cell.classList.toggle("fillt", inBlock(m.fillTo, r, c));
    if (m.opts.onFill && m.sel && m.sel.r1 === r && m.sel.c1 === c) cell.append(fillHandle());
  });
}

export function createSelection(h: Host): Selection {
  const m = h.m;
  let drag = false;
  let moved = false;

  const set = (b: Block | null): void => {
    const changed = !same(m.sel, b);
    m.sel = b;
    paintSel(h.frame().body, m);
    if (changed) h.emitSelect();
  };
  const down = (e: MouseEvent): void => {
    if (!m.opts.selectable || e.button !== 0) return;
    const at = cellAt(e.target);
    if (!at) return;
    h.closePop();
    if (e.shiftKey) {
      const a = m.anchor ?? m.cur;
      m.anchor = a;
      set(blockBetween(a, at));
      e.preventDefault();
      return;
    }
    m.anchor = at;
    drag = true;
    moved = false;
    set(blockBetween(at, at));
  };
  const over = (e: MouseEvent): void => {
    if (!drag || !m.anchor) return;
    const at = cellAt(e.target);
    if (!at) return;
    moved = true;
    set(blockBetween(m.anchor, at));
  };
  const up = (): void => {
    if (!drag) return;
    drag = false;
    const s = m.sel;
    if (moved && s && m.anchor) {
      // the cell the press ended on becomes the current one
      m.cur = { r: s.r0 === m.anchor.r ? s.r1 : s.r0, c: s.c0 === m.anchor.c ? s.c1 : s.c0 };
      h.paint(true);
      h.focusCur();
    }
  };
  const key = (e: KeyboardEvent): boolean => {
    if (!m.opts.selectable) return false;
    if ((e.ctrlKey || e.metaKey) && (e.key === "a" || e.key === "A") && m.shown.length && m.cols.length) {
      m.anchor = { r: 0, c: 0 };
      set({ r0: 0, c0: 0, r1: m.shown.length - 1, c1: m.cols.length - 1 });
      h.paint(true);
      h.focusCur();
      return true;
    }
    if (e.key === "Escape" && m.sel) {
      m.anchor = null;
      set(null);
      h.paint(true);
      h.focusCur();
      return true;
    }
    return false;
  };
  return { set, down, over, up, dragging: () => drag, key };
}
