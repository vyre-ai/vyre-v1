// The table's presses and keys, wired once to the root. Everything a press means is done by the parts it is given.
import { moveChoice, pickedChoice, togglePick, typed } from "./choice.ts";
import type { Editor } from "./edit.ts";
import type { Extras } from "./extras.ts";
import type { HeaderMenu } from "./hmenu.ts";
import type { Host } from "./host.ts";
import { HEAD_H, rowHeight } from "./model.ts";
import { cellAt, type Selection } from "./select.ts";
import type { Transfer } from "./transfer.ts";

export interface Parts {
  h: Host;
  edit: Editor;
  sel: Selection;
  tr: Transfer;
  x: Extras;
  menu: HeaderMenu;
  signal: AbortSignal;
  setSort(key: string): void;
  openSource(): void;
  activate(): void;
  toggleGroup(value: string): void;
  toggleDetail(rowId: string): void;
  /** Called after the find field changed. */
  refind(text: string): void;
}

export function attachEvents(p: Parts): void {
  const { h, edit, sel, tr, x, menu } = p;
  const m = h.m;
  const on = { signal: p.signal };
  const root = h.root;
  const ctrl = (e: KeyboardEvent | MouseEvent): boolean => e.ctrlKey || e.metaKey;

  root.addEventListener(
    "click",
    (e) => {
      const t = e.target instanceof Element ? e.target : null;
      if (menu.isOpen() && !t?.closest(".tb-menu,[data-a=hmenu]")) menu.close();
      const act = t?.closest<HTMLElement>("[data-a]")?.dataset["a"];
      if (act === "hmenu") return menu.open(Number(t?.closest<HTMLElement>("[data-a=hmenu]")?.dataset["c"]));
      if (act === "mi") return menu.pick(t?.closest<HTMLElement>("[data-a=mi]")?.dataset["k"] ?? "");
      if (act === "more") return x.showMore();
      if (act === "gmore") return x.groupMore(Number(t?.closest<HTMLElement>("[data-a=gmore]")?.dataset["g"]));
      if (act === "keep" || act === "take") return edit.settle(act === "take");
      if (act === "opt") {
        if (m.edit) m.edit.value = t?.closest<HTMLElement>("[data-a=opt]")?.dataset["v"] ?? m.edit.value;
        return void edit.commit(null);
      }
      if (act === "pick") {
        togglePick(m, t?.closest<HTMLElement>("[data-a=pick]")?.dataset["v"]);
        h.paint(true);
        h.focusEditor(false);
        return;
      }
      if (act === "cyes" || act === "cno") return x.answer(act === "cyes");
      if (act === "bulk") return x.bulk(t?.closest<HTMLElement>("[data-a=bulk]")?.dataset["k"] ?? "");
      if (act === "bclear") return x.clearChecked();
      if (act === "check" || act === "checkall") return;
      const head = t?.closest<HTMLElement>("[data-a=sort]");
      if (head) {
        const col = m.cols[Number(head.dataset["c"])];
        if (col) p.setSort(col.key);
        return;
      }
      const g = t?.closest<HTMLElement>("[data-a=group]");
      if (g) {
        const grp = m.groups[Number(g.dataset["g"])];
        if (grp) p.toggleGroup(grp.value);
        return;
      }
      const open = t?.closest<HTMLElement>("[data-a=open]");
      if (open) {
        const row = m.shown[Number(open.dataset["r"])];
        if (row) m.opts.onOpen?.(row);
        return;
      }
      const d = t?.closest<HTMLElement>("[data-a=detail]");
      if (d) {
        const row = m.shown[Number(d.dataset["r"])];
        if (row) p.toggleDetail(row.id);
        return;
      }
      const at = cellAt(e.target);
      if (at) {
        if (x.takeHeld()) return;
        if (m.pop) h.closePop();
        const again = m.picked && m.cur.r === at.r && m.cur.c === at.c && !m.edit && !e.shiftKey;
        m.picked = true;
        m.cur = at;
        // a list of ticks saves as it goes, so leaving its cell just closes it
        const open = m.edit;
        if (open && m.cols.find((c) => c.key === open.key)?.picks && (m.shown[at.r]?.id !== open.rowId || m.cols[at.c]?.key !== open.key)) m.edit = null;
        h.paint(true);
        h.focusCur();
        if (again && m.opts.pressToEdit) p.activate();
      }
    },
    on,
  );
  root.addEventListener(
    "dblclick",
    (e) => {
      const at = cellAt(e.target);
      if (!at) return;
      m.cur = at;
      p.activate();
    },
    on,
  );
  root.addEventListener(
    "mousedown",
    (e) => {
      if (e.target instanceof Element && e.target.closest("[data-a=fill]")) tr.fillDown(e);
      else {
        sel.down(e);
        const at = cellAt(e.target);
        if (at && e.button === 0 && !m.edit) x.holdStart(at);
      }
    },
    on,
  );
  root.addEventListener(
    "mouseover",
    (e) => {
      if (tr.filling()) tr.fillOver(e);
      else sel.over(e);
      const over = cellAt(e.target);
      if (over) x.holdOver(over);
    },
    on,
  );
  window.addEventListener(
    "mouseup",
    () => {
      x.holdStop();
      tr.fillUp();
      sel.up();
    },
    on,
  );
  root.addEventListener(
    "change",
    (e) => {
      const t = e.target;
      if (!(t instanceof HTMLInputElement)) return;
      if (t.dataset["a"] === "check") x.setChecked([t.dataset["id"] ?? ""], t.checked);
      else if (t.dataset["a"] === "checkall") x.setChecked(m.shown.map((r) => r.id), t.checked);
    },
    on,
  );
  /** The history of the current cell: what a held press asks for, from the keyboard too (the menu key, Shift F10 or Alt H) and from the right button. */
  const history = (): void => {
    const row = m.shown[m.cur.r];
    const col = m.cols[m.cur.c];
    if (row && col) m.opts.onHold?.(row, col);
  };
  root.addEventListener(
    "contextmenu",
    (e) => {
      const at = cellAt(e.target);
      if (!at || !m.opts.onHold) return;
      e.preventDefault();
      m.cur = at;
      m.picked = true;
      history();
    },
    on,
  );
  root.addEventListener("paste", (e) => tr.paste(e), on);
  root.addEventListener("copy", (e) => tr.copy(e), on);
  root.addEventListener(
    "input",
    (e) => {
      const t = e.target;
      if (t instanceof HTMLInputElement && t.classList.contains("tb-find-i")) p.refind(t.value);
      else if ((t instanceof HTMLInputElement || t instanceof HTMLSelectElement) && t.dataset["a"] === "ed" && m.edit) {
        m.edit.value = t.value;
        if (m.opts.typeAhead && t instanceof HTMLInputElement && t.getAttribute("role") === "combobox") typed(m, root);
      }
    },
    on,
  );
  root.addEventListener(
    "keydown",
    (e) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t instanceof HTMLInputElement && t.classList.contains("tb-add-i")) {
        if (e.key === "Enter") {
          e.preventDefault();
          const text = t.value;
          t.value = "";
          void x.add(text);
        }
        return;
      }
      if (e.key === "Escape" && x.asking()) {
        e.preventDefault();
        x.answer(false);
        return;
      }
      if (e.key === "Escape" && m.pop) {
        e.preventDefault();
        h.closePop();
        return;
      }
      if (t?.getAttribute("data-a") === "ed") {
        const ed = m.edit;
        const col = ed ? m.cols.find((c) => c.key === ed.key) : undefined;
        if (ed && col && t.getAttribute("role") === "combobox") {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            moveChoice(m, root, e.key === "ArrowDown" ? 1 : -1);
            return;
          }
          if (col.picks && e.key === "Enter") {
            e.preventDefault();
            togglePick(m);
            h.paint(true);
            h.focusEditor(false);
            return;
          }
          if (col.picks && e.key === "Tab") {
            e.preventDefault();
            edit.cancel();
            return;
          }
          if (e.key === "Enter" || e.key === "Tab") {
            e.preventDefault();
            const v = pickedChoice(col, ed);
            if (v === null) return;
            ed.value = v;
            void edit.commit(e.key === "Tab" ? { dr: 0, dc: e.shiftKey ? -1 : 1 } : null);
            return;
          }
        }
        if (e.key === "Enter") {
          e.preventDefault();
          void edit.commit(null);
        } else if (e.key === "Escape") {
          e.preventDefault();
          edit.cancel();
        } else if (e.key === "Tab") {
          e.preventDefault();
          void edit.commit({ dr: 0, dc: e.shiftKey ? -1 : 1 });
        }
        return;
      }
      if (t !== h.frame().scroll && !t?.classList.contains("tb-c")) return;
      const k = e.key;
      if (ctrl(e) && m.opts.undo && (k === "z" || k === "Z" || k === "y" || k === "Y")) {
        e.preventDefault();
        const redo = k === "y" || k === "Y" || e.shiftKey;
        void (redo ? edit.redo() : edit.undo()).then((ok) => {
          if (!ok) m.opts.onError?.(new Error("That could not be taken back."));
        });
        return;
      }
      if (sel.key(e) || tr.key(e)) {
        e.preventDefault();
        return;
      }
      if (e.altKey && (k === "ArrowDown" || k === "ArrowUp")) {
        const row = m.shown[m.cur.r];
        if (row && m.opts.detail?.height(row) != null && m.open.has(row.id) === (k === "ArrowUp")) p.toggleDetail(row.id);
        e.preventDefault();
        return;
      }
      const page = Math.max(1, Math.floor((m.viewH - HEAD_H) / rowHeight(m)) - 1);
      const { r, c } = m.cur;
      const ext = e.shiftKey && !!m.opts.selectable;
      if (k === "ArrowDown") h.moveTo(r + 1, c, ext);
      else if (k === "ArrowUp") h.moveTo(r - 1, c, ext);
      else if (k === "ArrowRight") h.moveTo(r, c + 1, ext);
      else if (k === "ArrowLeft") h.moveTo(r, c - 1, ext);
      else if (k === "PageDown") h.moveTo(r + page, c, ext);
      else if (k === "PageUp") h.moveTo(r - page, c, ext);
      else if (k === "Home") h.moveTo(ctrl(e) ? 0 : r, 0, ext);
      else if (k === "End") h.moveTo(ctrl(e) ? m.shown.length - 1 : r, m.cols.length - 1, ext);
      else if (k === "Enter" && e.shiftKey && m.opts.openArrow) {
        const row = m.shown[m.cur.r];
        if (row) m.opts.onOpen?.(row);
      } else if (k === "Enter") p.activate();
      else if (k === "ContextMenu" || (k === "F10" && e.shiftKey) || (e.altKey && e.code === "KeyH")) history();
      else if ((k === "s" || k === "S") && !ctrl(e) && !e.altKey) p.openSource();
      else if (k.length === 1 && !ctrl(e) && !e.altKey) {
        const col = m.cols[c];
        if (col?.editable && m.opts.onEdit) edit.start(k);
        else return;
      } else return;
      e.preventDefault();
    },
    on,
  );
}
