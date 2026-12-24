// The table's smaller options: check boxes with a bulk bar, the question before a fill or paste, a press held on a cell, the Show more line and the new row line.
import { el } from "./draw.ts";
import type { Host } from "./host.ts";
import type { Pos } from "./model.ts";
import type { PendingChange, TableRow } from "./types.ts";

export interface Extras {
  /** Draw the bar above the grid: the question waiting for a yes, and the bulk bar. */
  drawBar(): void;
  /** Draw the Show more line. */
  drawMore(): void;
  setChecked(ids: readonly string[], on: boolean, notify?: boolean): void;
  checkedIds(): string[];
  bulk(action: string): void;
  clearChecked(): void;
  /** A fill or a paste is about to write: ask first when the table was told to, then run `go`. */
  ask(change: PendingChange, go: () => void): void;
  answer(yes: boolean): void;
  asking(): boolean;
  holdStart(at: Pos): void;
  holdStop(): void;
  /** The pointer is over this cell: a hold that began on another one is over. */
  holdOver(at: Pos): void;
  /** True once, right after a hold fired: the press that ends it is not a click. */
  takeHeld(): boolean;
  showMore(): void;
  /** Show one more page of the group at this position (its "Show N more" line). */
  groupMore(gi: number): void;
  add(text: string): Promise<void>;
}

const cells = (n: number): string => `Set ${n} ${n === 1 ? "cell" : "cells"}?`;

export function createExtras(h: Host): Extras {
  const m = h.m;
  let raf = 0;
  let held = false;
  let heldAt: Pos | null = null;

  const bar = (): HTMLElement => h.frame().bar;
  const drawBar = (): void => {
    const b = bar();
    b.replaceChildren();
    if (m.ask) {
      const q = el("div", "tb-conf");
      q.setAttribute("role", "alertdialog");
      q.setAttribute("aria-label", "Confirm");
      q.append(el("span", "tb-cq", m.ask.text));
      const yes = el("button", "tb-pb", "Set them");
      yes.type = "button";
      yes.dataset["a"] = "cyes";
      const no = el("button", "tb-pb", "Leave them");
      no.type = "button";
      no.dataset["a"] = "cno";
      q.append(yes, no);
      b.append(q);
    }
    if (m.opts.checkable && m.opts.bulkBar !== false && m.checked.size > 0) {
      const q = el("div", "tb-bulk");
      q.setAttribute("role", "region");
      q.setAttribute("aria-label", "Selected rows");
      q.append(el("span", "tb-bn", `${m.checked.size} selected`));
      for (const it of m.opts.bulk ?? []) {
        const x = el("button", "tb-pb", it.label);
        x.type = "button";
        x.dataset["a"] = "bulk";
        x.dataset["k"] = it.key;
        q.append(x);
      }
      const clear = el("button", "tb-pb", "Clear");
      clear.type = "button";
      clear.dataset["a"] = "bclear";
      q.append(clear);
      b.append(q);
    }
  };

  const remaining = (): number => (m.limit > 0 ? Math.max(0, m.total - m.limit) : 0);
  const drawMore = (): void => {
    const box = h.frame().more;
    box.replaceChildren();
    const n = remaining();
    if (!n || m.opts.loading) return;
    const b = el("button", "tb-pb", `Show ${Math.min(n, m.opts.pageSize ?? n)} more`);
    b.type = "button";
    b.dataset["a"] = "more";
    box.append(b);
  };
  const showMore = (): void => {
    if (!m.opts.pageSize) return;
    m.limit += m.opts.pageSize;
    h.render();
  };

  const rowsChecked = (): TableRow[] => m.rows.filter((r) => m.checked.has(r.id));
  const setChecked = (ids: readonly string[], on: boolean, notify = true): void => {
    for (const id of ids) {
      if (on) m.checked.add(id);
      else m.checked.delete(id);
    }
    if (notify) m.opts.onCheck?.([...m.checked]);
    h.render();
  };

  const ask = (c: PendingChange, go: () => void): void => {
    const run = (): void => {
      const stop = (err: unknown): void => m.opts.onError?.(err);
      if (!m.opts.onConfirm) return go();
      void Promise.resolve(m.opts.onConfirm(c))
        .then((ok) => {
          if (ok && !h.dead()) go();
        })
        .catch(stop);
    };
    if (!m.opts.confirm) return run();
    m.ask = {
      text: cells(c.cells),
      yes: () => {
        m.ask = null;
        drawBar();
        run();
      },
    };
    drawBar();
    bar().querySelector<HTMLElement>("[data-a=cyes]")?.focus();
  };
  const answer = (yes: boolean): void => {
    const a = m.ask;
    if (!a) return;
    if (yes) a.yes();
    else {
      m.ask = null;
      drawBar();
      h.focusCur();
    }
  };

  const holdStop = (): void => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };
  const holdStart = (at: Pos): void => {
    holdStop();
    held = false;
    heldAt = at;
    if (!m.opts.onHold) return;
    let t0 = -1;
    const frame = (ts: number): void => {
      if (h.dead()) return;
      if (t0 < 0) t0 = ts;
      if (ts - t0 < 550) {
        raf = requestAnimationFrame(frame);
        return;
      }
      raf = 0;
      const row = m.shown[at.r];
      const col = m.cols[at.c];
      if (row && col) {
        held = true;
        m.opts.onHold?.(row, col);
      }
    };
    raf = requestAnimationFrame(frame);
  };

  return {
    drawBar,
    drawMore,
    setChecked,
    checkedIds: () => [...m.checked],
    bulk: (action) => m.opts.onBulk?.(action, rowsChecked()),
    clearChecked: () => setChecked([...m.checked], false),
    ask,
    answer,
    asking: () => m.ask !== null,
    holdStart,
    holdStop,
    holdOver: (at) => {
      if (raf && heldAt && (heldAt.r !== at.r || heldAt.c !== at.c)) holdStop();
    },
    takeHeld: () => {
      const was = held;
      held = false;
      return was;
    },
    showMore,
    groupMore: (gi) => {
      const g = m.groups[gi];
      const size = m.opts.group?.pageSize;
      if (!g || !size) return;
      m.groupLimit.set(g.value, (m.groupLimit.get(g.value) ?? size) + size);
      h.render();
    },
    add: async (text) => {
      const t = text.trim();
      if (!t || !m.opts.onAdd) return;
      try {
        await m.opts.onAdd(t);
      } catch (err) {
        m.opts.onError?.(err);
      }
    },
  };
}
