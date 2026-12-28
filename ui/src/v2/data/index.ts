// The data surface (round 7, next-data): tables and the places files live. mount(el, ctx) draws one of three views:
//   tables  the list of tables, and the one field that makes a new one
//   table   one table: sort, find, filter by sentence, group, board and cards, editing in place, the Source of a value
//   mounts  "Files, wherever they live": the places, their state and what changed
// State (sort, find, open panels, edits, the typed draft) lives inside mount, so two mounts never share it. Every effect goes through ctx.data.act;
// every value from data is set through E (escape) or as text. The prototype's logic is kept as it was and split by job: part-a (filters, columns, table
// pieces), part-b (editing in place, cells and rows), part-c (the three views, drawing, events), part-d (asking, effects, the Source, start tokens).
import { dayOf } from "./format.ts";
import { HIDDEN } from "./row-load.ts";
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
import { installColumnJobs } from "./column-jobs.ts";
import { installJobs } from "./jobs.ts";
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
  installJobs(Z);
  installColumnJobs(Z);
  const { render, visW, wire, loadTable, applyTokens, agentEdit, ST, LIVE } = Z.f;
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
        draw();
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

  let failed = false; // the last read did not arrive: the panel says so until it is read again
  let wanted: string | null = null; // the table being read
  let turn = 0; // only the newest read may draw
  let booting = false;

  /** A table with nothing to show, or a read that failed, says so inside the panel. */
  const blank = (text: string): HTMLElement => {
    const pane = document.createElement("div");
    const box = document.createElement("div");
    const line = document.createElement("p");
    pane.className = "dt-pane";
    box.className = "dt-blank";
    line.textContent = text;
    box.append(line);
    pane.append(box);
    el.replaceChildren(pane);
    el.dataset["ready"] = "1";
    return box;
  };
  const fail = (e: unknown): void => {
    failed = true;
    // trying again does not bring back a table that is gone or closed to this person: the server never says which
    if (HIDDEN.test(String((e as { code?: unknown } | null)?.code ?? ""))) return void blank("This table is gone, or it is not shared with you.");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "dt-sec";
    button.textContent = "Try again";
    button.addEventListener("click", (e) => {
      e.stopPropagation(); // not a press on a table: there is none yet
      retry();
    });
    blank("This could not be read.").append(button);
  };
  const draw = (): void => {
    if (failed || wanted !== null) return; // never the table from before in place of the one asked for
    if (o.view === "table" && !Z.LOADED[o.id]) return void blank("This table has nothing to show yet.");
    render(o);
  };
  /** Reads a table and makes it the one to draw. False when it could not be read, or the person went on meanwhile. */
  const bring = async (id: string): Promise<boolean> => {
    const mine = ++turn;
    failed = false;
    wanted = id;
    let got: string | null = null;
    let why: unknown;
    try {
      got = await loadTable(id);
    } catch (e) {
      why = e; // said below, in the panel
    }
    if (V.dead || mine !== turn) return false;
    wanted = null;
    o.id = got ?? id;
    if (got === null) fail(why);
    return got !== null;
  };
  const open = (id: string): void => void bring(id).then((there) => there && draw());
  function retry(): void {
    if (V.dead || !failed) return;
    if (V.LOADED_ALL) open(o.id);
    else void boot();
  }

  async function boot(): Promise<void> {
    if (booting) return;
    booting = true;
    failed = false;
    try {
      const [t, l, m, h] = await Promise.all([V.ctx.data.get("data.today"), V.ctx.data.get("data.list"), V.ctx.data.get("data.mounts"), V.ctx.data.get("data.held")]);
      if (V.dead) return;
      V.TODAY = typeof t === "string" ? t : dayOf(V.ctx.now());
      V.LIST = Array.isArray(l) ? (l as ListItem[]) : [];
      V.MOUNTS = Array.isArray(m) ? (m as MountRow[]) : [];
      V.HELD = Array.isArray(h) ? (h as HeldRow[]) : [];
      V.MOUNTS.forEach((mm, i) => {
        if (mm.changes) CHG[i] = mm.changes.map((c) => [c.by, c.what, c.file, c.place, c.when, c.field, c.before, c.now]);
      });
      { const vw = visW(el); V.narrow = !!(vw && vw < 560); V.mid = !V.narrow && !!(vw && vw < 960); }
      // from here on a press is answered at once: the first table is read like any other, and gives way to one asked for since
      V.LOADED_ALL = true;
      if (o.view === "table" && !(await bring(o.id || V.LIST[0]?.id || "customers"))) return;
      const tk = o.start as string[];
      if (o.view === "mounts" && tk.includes("changes")) { ST.mounts.chg = 0; ST.mounts.see["0:0"] = true; }
      if (o.view === "table" && Z.LOADED[o.id]) {
        LIVE[o.id] = o;
        applyTokens(o, tk);
        offs.push(V.ctx.data.watch("data.edits", { id: o.id }, (v) => { if (v) agentEdit(o.id, v as AgentEdit); }));
      }
      const w0 = visW(el);
      Z.wst = w0 ? stateOf(w0) : undefined;
      draw();
      if (o.view === "table" && tk.includes("edit") && !o.stillTok) {
        const i = el.querySelector<HTMLInputElement>(".dt-ed");
        if (i) i.focus({ preventScroll: true });
      }
    } catch (e) {
      if (!V.dead) fail(e);
    } finally {
      booting = false;
    }
  }
  el.classList.add("v2-data");
  window.addEventListener("online", retry);
  offs.push(() => window.removeEventListener("online", retry));
  void boot();

  const surface: DataSurface = {
    update(next: Partial<SurfaceCtx>): void {
      if (V.dead) return;
      V.ctx = { ...V.ctx, ...next };
      if (next.theme) o.theme = next.theme;
      // a phone keeps one screen and only tells it the new address: the id alone says whether that is the list or a table
      const moved = !next.view && next.id !== undefined && next.id !== (wanted ?? o.id) && !isRow(next.id);
      const view = next.view && next.view !== o.view ? viewFor(next.view, next.id ?? o.id) : moved ? viewFor(undefined, next.id) : o.view;
      const viewed = view !== o.view;
      o.view = view;
      // leaving the table for the list or the mounts clears the old table id, so pressing the same table again opens it
      if (view !== "table" && (moved || viewed)) o.id = "";
      const asked = next.id && o.view === "table" && next.id !== (wanted ?? o.id) ? next.id : null;
      if (!V.LOADED_ALL) {
        // the first read is still on its way and opens what is asked for by then; when it failed, asking for something reads again
        if (next.id) o.id = next.id;
        if (failed && (viewed || next.id)) void boot();
        return;
      }
      if (asked) return open(asked);
      if (viewed) {
        if (o.view === "table") return open(next.id || o.id || V.LIST[0]?.id || "customers");
        turn++;
        failed = false;
        wanted = null;
      } else if (failed && next.id) return retry();
      draw();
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
