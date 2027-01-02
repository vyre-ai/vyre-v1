// The data surface's grid: the shared table (ui/src/v2/table) drawn into the table view, told what to show and what to do from this mount's state (grid-options.ts).
// The table owns the cursor, the open edit, the selection and the popovers, so one table lives as long as the view does and each draw hands it the new state.
import { whoName } from "../../../../lib/who.ts";
import { castName } from '../cast.ts';
import { NAMES, fdate } from "./format.ts";
import type { Cell } from "./queries.ts";
import { gridOptions, reopenGrid, startGrid, type GridParts } from "./grid-options.ts";
import type { Scope } from "./scope.ts";
import { mountTable, type TableHandle } from "../table/index.ts";
import type { Col, Opts, TState } from "./types.ts";

/** Events the grid keeps to itself: the surface's own handlers know other class names and would misread them. */
const KEEP: ReadonlyArray<keyof HTMLElementEventMap> = ["click", "dblclick", "mousedown", "mouseover", "keydown", "keyup", "input", "change", "focusout", "paste", "copy", "contextmenu", "dragstart"];

export function installGrid(Z: Scope): void {
  const V = Z.v;
  let host: HTMLElement | null = null;
  let table: TableHandle | null = null;

  const parts = (o: Opts, id: string, s: TState): GridParts => ({
    Z,
    o,
    id,
    s,
    table: () => table,
    colOf: (k: string): Col | undefined => (s.cols ?? []).find((x) => x.k === k),
    redo: () => {
      if (!V.dead) Z.f.render(o);
    },
  });

  /** The slot the table view leaves for the grid. */
  const slot = (): string => '<div class="dt-grid" data-grid></div>';

  function ensureHost(): HTMLElement {
    if (host) return host;
    const h = document.createElement("div");
    h.className = "dt-gridhost";
    for (const ev of KEEP) h.addEventListener(ev, (e) => e.stopPropagation());
    h.addEventListener("keydown", (e) => {
      const g = Z.g;
      if (g && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        const id = Z.f.tidOf(g);
        Z.f.undoLast(g, id, Z.f.TS(id));
      }
    });
    host = h;
    return h;
  }

  /** True when the focus is inside the grid (asked before the surface draws again, so it can be put back). */
  const hadFocus = (): boolean => !!host && host.contains(document.activeElement);

  /** Put the table in the slot the last draw left, and tell it what this state says. */
  function mountGrid(o: Opts, refocus: boolean): void {
    const place = Z.el.querySelector<HTMLElement>("[data-grid]");
    if (!place || o.view !== "table") {
      table?.unmount();
      table = null;
      host = null;
      return;
    }
    const id = Z.f.tidOf(o);
    const s = Z.f.TS(id);
    const p = parts(o, id, s);
    const opts = gridOptions(p);
    const h = ensureHost();
    place.replaceWith(h);
    if (!table) table = mountTable(h, opts);
    else table.update(opts);
    table.check([...s.sel].map(String));
    if (!s._gi) {
      s._gi = true;
      startGrid(p);
    } else reopenGrid(p);
    if (refocus) table.focus();
  }

  /** A press elsewhere on the surface: the grid drops its popover and menu. */
  const dismiss = (): void => table?.dismiss();

  /** A person asks to take someone off the Do not contact list: the reason goes with the ask. */
  function askRemove(o: Opts, id: string, s: TState, i: number): void {
    const r = s.rows[i];
    if (!r) return;
    s.saved = `Asked ${castName("jordan")} to approve taking ${r.name} off the list. Reason on file: ${String(r.why).toLowerCase()}, ${fdate(String(r.added), V.TODAY)}.`;
    s.undo = null;
    s.open = null;
    Z.f.act(o, { type: "ask", kind: "dnc-remove", to: "jordan", person: r.name, why: r.why, count: 1, table: id });
    Z.f.render(o);
  }

  /** An agent changed a cell: the grid patches it and, if a person has that cell open, asks them (Keep mine or Take theirs). */
  function gridExternal(id: string, i: number, k: string, value: Cell, by: string): void {
    const g = Z.g;
    if (!table || !g || g.view !== "table" || Z.f.tidOf(g) !== id) return;
    const s = Z.f.TS(id);
    const r = s.rows[i];
    const x = (s.cols ?? []).find((c) => c.k === k);
    const shown = x && r ? Z.f.cell(x, { ...r, [k]: value }) : String(value ?? "");
    table.external(String(i), k, value, whoName(by, NAMES[by]), shown);
  }

  Object.assign(Z.f, { slot, mountGrid, hadFocus, dismiss, askRemove, gridExternal });
}
