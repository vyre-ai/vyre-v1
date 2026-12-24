// The data surface (round 7, next-data): tables and the places files live. mount(el, ctx) draws one of three views:
//   tables  the list of tables, and the one field that makes a new one
//   table   one table: sort, find, filter by sentence, group, board and cards, editing in place, the Source of a value
//   mounts  "Files, wherever they live": the places, their state and what changed
// State (sort, find, open panels, edits, the typed draft) lives inside mount, so two mounts never share it. Every effect goes through ctx.data.act;
// every value from data is set through E (escape) or as text. The prototype's logic is kept as it was and split by job: part-a (filters, columns, table
// pieces), part-b (editing in place, cells and rows), part-c (the three views, drawing, events), part-d (asking, effects, the Source, start tokens).
import type { Surface, SurfaceCtx } from "../surface.ts";
import type { AgentEdit, HeldRow, ListItem, MountRow } from "./queries.ts";
import { newScope } from "./scope.ts";
import type { Opts } from "./types.ts";
import type { SurfaceAction, SurfaceTarget } from "../surface.ts";
import { installA } from "./part-a.ts";
import { installB } from "./part-b.ts";
import { installC } from "./part-c.ts";
import { installD } from "./part-d.ts";
import { installGrid } from "./grid.ts";
import { mountRow } from "./row-view.ts";

/** A row's page is named "list~row" (or "db~database~place~key~table"): the address alone brings the same row back. */
const isRow = (id: string | undefined): boolean => !!id && id.includes("~");

/** An address keeps the list and not the view, so a list that is named opens as that list. */
const viewFor = (view: string | undefined, id: string | undefined): string => {
  if (isRow(id)) return "row";
  if (view && ["tables", "table", "mounts"].includes(view)) return view;
  if (id === "mounts") return "mounts";
  return id ? "table" : "tables";
};

export interface DataSurface extends Surface {
  /** An agent changed a value: its face shows in the cell. Also arrives through the data.edits watch. */
  agentEdit(id: string, d: AgentEdit): boolean;
}

export function mount(el: HTMLElement, ctx0: SurfaceCtx): DataSurface {
  if (isRow(ctx0.id)) return { ...mountRow(el, ctx0), agentEdit: () => false };
  const Z = newScope(el, ctx0);
  const V = Z.v;
  const { offs, CHG } = Z;
  installA(Z);
  installB(Z);
  installC(Z);
  installD(Z);
  installGrid(Z);
  const { render, visW, wire, loadTable, applyTokens, agentEdit, mAdd, ST, ASK_TEXT, LIVE } = Z.f;
  /* ---------- mount ---------- */
  const o: Opts = {
    el,
    view: V.ctx.view,
    id: V.ctx.id ?? "",
    stillTok: false,
    tok: [],
    theme: V.ctx.theme,
    start: V.ctx.start ?? [],
    get onAction() {
      return (a: SurfaceAction) => V.ctx.onAction(a);
    },
    get onOpen() {
      return (t: SurfaceTarget) => V.ctx.onOpen(t);
    },
  };
  const tk0: string[] = o.start;
  if (tk0.includes("hostile") || tk0.includes("headmenu")) {
    o.view = "table";
    if (!tk0.some((x) => x.indexOf("id=") === 0) && (!o.id || o.id === "customers")) o.id = "leads";
  }
  if (tk0.includes("dnc") || tk0.includes("held")) {
    o.view = "table";
    o.id = "dnc";
  } else if (tk0.includes("notes")) {
    o.view = "table";
    o.id = "notes";
  }
  o.view = viewFor(o.view, o.id);
  o.stillTok = tk0.includes("still");
  o.tok = tk0;
  Z.g = o;
  wire(el);

  let ro: ResizeObserver | null = null;
  const stateOf = (w: number): string => (w < 560 ? "n" : w < 960 ? "m" : "w");
  if (typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver(() => {
      const w = visW(el);
      if (V.dead || !w || !V.LOADED_ALL) return;
      const st = stateOf(w);
      if (Z.wst !== undefined && Z.wst !== st) {
        Z.wst = st;
        render(o);
      } else Z.wst = st;
    });
    ro.observe(el);
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      if (getComputedStyle(a).overflowX !== "visible") {
        ro.observe(a);
        break;
      }
    }
  }

  /** A table that could not be read, or has no definition, says so in plain words instead of throwing. */
  const draw = (): void => {
    if (o.view === "table" && !Z.LOADED[o.id]) {
      el.innerHTML = `<div class="dt-pane"><p class="dt-note">This table has nothing to show yet.</p></div>`;
      el.dataset["ready"] = "1";
      return;
    }
    render(o);
  };

  async function boot(): Promise<void> {
    try {
      const [t, l, m, h] = await Promise.all([V.ctx.data.get("data.today"), V.ctx.data.get("data.list"), V.ctx.data.get("data.mounts"), V.ctx.data.get("data.held")]);
      if (V.dead) return;
      V.TODAY = typeof t === "string" ? t : new Date(V.ctx.now()).toISOString().slice(0, 10);
      V.LIST = Array.isArray(l) ? (l as ListItem[]) : [];
      V.MOUNTS = Array.isArray(m) ? (m as MountRow[]) : [];
      V.HELD = Array.isArray(h) ? (h as HeldRow[]) : [];
      V.MOUNTS.forEach((mm, i) => {
        if (mm.changes) CHG[i] = mm.changes.map((c) => [c.by, c.what, c.file, c.place, c.when, c.field, c.before, c.now]);
      });
      if (o.view === "table") o.id = await loadTable(o.id || V.LIST[0]?.id || "customers");
      if (V.dead) return;
      const tk = o.start as string[];
      { const vw = visW(el); V.narrow = !!(vw && vw < 560); V.mid = !V.narrow && !!(vw && vw < 960); }
      if (o.view === "mounts" && tk.includes("changes")) { ST.mounts.chg = 0; ST.mounts.see["0:0"] = true; }
      if (o.view === "tables" && tk.includes("ask")) { ST.tables.draft = ASK_TEXT; ST.tables.plan = true; }
      if (o.view === "table" && Z.LOADED[o.id]) {
        LIVE[o.id] = o;
        applyTokens(o, tk);
        offs.push(V.ctx.data.watch("data.edits", { id: o.id }, (v) => { if (v) agentEdit(o.id, v as AgentEdit); }));
      }
      const w0 = visW(el);
      Z.wst = w0 ? stateOf(w0) : undefined;
      V.LOADED_ALL = true;
      draw();
      if (o.view === "table" && tk.includes("edit") && !o.stillTok) {
        const i = el.querySelector<HTMLInputElement>(".dt-ed");
        if (i) i.focus({ preventScroll: true });
      }
    } catch {
      el.classList.add("v2-data");
      el.innerHTML = `<div class="dt-pane"><p class="dt-note">This could not be read. Try again in a moment.</p></div>`;
      el.dataset["ready"] = "1";
    }
  }
  el.classList.add("v2-data");
  void boot();

  const surface: DataSurface = {
    update(next: Partial<SurfaceCtx>): void {
      if (V.dead) return;
      V.ctx = { ...V.ctx, ...next };
      if (next.theme) o.theme = next.theme;
      if (next.view && next.view !== o.view) {
        o.view = viewFor(next.view, next.id ?? o.id);
        if (o.view === "table" && Z.LOADED[o.id]) {
          void loadTable(next.id ?? o.id ?? V.LIST[0]?.id ?? "customers").then((id: string) => {
            o.id = id;
            if (!V.dead) draw();
          });
          return;
        }
      } else if (next.id && next.id !== o.id && o.view === "table") {
        void loadTable(next.id).then((id: string) => {
          o.id = id;
          if (!V.dead) draw();
        });
        return;
      }
      if (V.LOADED_ALL) draw();
    },
    say(text: string): boolean {
      const v = String(text || "").trim();
      if (!v || V.dead || !V.LOADED_ALL) return false;
      if (o.view === "tables") {
        ST.tables.draft = v;
        ST.tables.plan = true;
        render(o);
        return true;
      }
      if (o.view === "mounts") {
        ST.mounts.draft = v;
        mAdd(o);
        return true;
      }
      return false;
    },
    hint(): string {
      return o.view === "mounts" ? "Paste a folder address" : "Ask or change Tables";
    },
    agentEdit,
    unmount(): void {
      V.dead = true;
      ro?.disconnect();
      offs.forEach((f) => f());
      el.replaceChildren();
      el.classList.remove("v2-data");
      delete el.dataset["ready"];
      Z.g = null;
    },
  };
  return surface;
}
