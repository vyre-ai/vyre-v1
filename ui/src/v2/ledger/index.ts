// The ledger (Activity): views task and ledger. State lives inside mount; every read and every change goes through ctx.data.
import { deviceZone } from "../../../../lib/zones.ts";
import { DataError } from "../provider/types.ts";
import type { Found, LedgerPage, TaskView } from "./queries.ts";
import { render, type View } from "./render.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { waySayer } from "../shell/path-say.ts";

export type { Surface, SurfaceCtx };
type Kind = View["view"];
const KINDS: Kind[] = ["task", "ledger"];

export function mount(el: HTMLElement, first: SurfaceCtx): Surface {
  let ctx = first;
  let alive = true;
  let sig = "";
  let scrollToChecks = false;
  let unwatch: () => void = () => {};
  const v: View = { view: "task", id: "v2", page: null, task: null, find: "", found: null, past: {}, open: {}, chk: {}, failed: "", now: first.now(), zone: deviceZone() };
  const start = () => ctx.start || [];
  /* "all" is what every back button and "Open the full record" ask for: the whole record, not a run of that name */
  const viewOf = (): Kind => (KINDS.includes(ctx.view as Kind) ? (ctx.view as Kind) : ctx.id === "all" ? "ledger" : "task");

  const sayWay = waySayer((a) => ctx.onAction(a));
  const draw = () => {
    if (!alive) return;
    sayWay(v.view === "task" && v.task ? [{ id: ctx.id || "v2", name: v.task.title }] : []);
    el.classList.add("v2-ledger");
    for (const k of KINDS) el.classList.toggle("v-" + k, k === v.view);
    el.classList.toggle("dark", ctx.theme === "dark");
    const top = el.scrollTop;
    v.now = ctx.now();
    el.innerHTML = render(v); // standard-ok: render() puts every value through esc()
    el.scrollTop = top;
    if (scrollToChecks) {
      const c = (el as { querySelector?: (s: string) => { offsetTop: number } | null }).querySelector?.(".l-chk");
      if (c) el.scrollTop = c.offsetTop - 24;
      scrollToChecks = false;
    }
  };
  let turn = 0;
  const read = async (st: string[], mine: () => boolean) => {
    if (v.view === "ledger") {
      const page = (await ctx.data.get("ledger.page", { start: st })) as LedgerPage;
      const found = v.find.trim() ? ((await ctx.data.get("ledger.find", { q: v.find })) as Found | null) : null;
      if (mine()) { v.page = page; v.found = found; }
    }
    else {
      const task = (await ctx.data.get("ledger.task", { start: st, id: v.id })) as TaskView | null;
      if (mine()) v.task = task;
    }
  };
  /* what was asked last is what shows: a slow answer for the task before it is dropped */
  const load = async () => {
    const id = ctx.id || "v2", mine = ((n: number) => () => n === turn)(++turn);
    if (id !== v.id) v.task = null;
    v.view = viewOf(); v.id = id;
    try {
      await read(start(), mine);
      if (mine()) v.failed = "";
    } catch (e) {
      if (!mine()) return;
      // a task that is gone, or is not this person's, is "Nothing here"; whatever was read before stays on screen
      if (e instanceof DataError && e.code?.endsWith("not_found")) { v.task = null; v.failed = ""; }
      else v.failed = e instanceof DataError ? e.sentence : "This could not be read.";
    }
  };
  const applyStart = async () => {
    const st = start(), s = ctx.view + ":" + (ctx.id || "") + ":" + st.join(",");
    if (s === sig) return;
    sig = s;
    for (const t of st) {
      if (t.startsWith("find=")) v.find = t.slice(5);
      else if (t === "open=past") v.past[ctx.id || "v2"] = true;
      else if (t === "seen") v.open["add60"] = true;
      else if (t === "sample" || t === "reported" || t === "restore") { v.chk[t] = true; scrollToChecks = true; }
      else if (t.startsWith("open=")) v.open[t.slice(5)] = true;
    }
    await load();
  };
  const run = (p: Promise<unknown>) => { p.then(draw, () => draw()); };
  const change = async (id: string, what: "restore" | "retire") => { await ctx.data.act("ledger.change", { id, do: what }); await load(); };

  async function press(a: string, k: string, d: Record<string, string | undefined>): Promise<void> {
    switch (a) {
      case "retry": await load(); return;
      case "past": v.past[k] = !v.past[k]; return;
      case "chk": v.chk[k] = !v.chk[k]; return;
      case "act": v.open[k] = !v.open[k]; return;
      case "les": ctx.onOpen({ kind: "learn", id: k }); return;
      case "retire": await change(k, "retire"); ctx.onAction({ type: "change-retire", id: k }); return;
      case "restore": await change(k, "restore"); ctx.onAction({ type: "change-restore", id: k }); return;
      case "open": ctx.onOpen({ kind: d["kind"] || "ledger", id: k }); return;
    }
  }
  const click = (e: { target: unknown }) => {
    const t = e.target as { closest?: (s: string) => unknown } | null;
    const b = (t?.closest ? t.closest("[data-la]") : null) as { dataset: Record<string, string | undefined> } | null;
    if (!b) return;
    run(press(b.dataset["la"]!, b.dataset["k"] || "", b.dataset));
  };
  el.addEventListener("click", click);

  applyStart().then(() => { draw(); unwatch = ctx.data.watch("ledger.page", {}, () => { load().then(draw, () => undefined); }); }, () => draw());

  return {
    way(id) {
      if (!id) ctx.onOpen({ kind: "ledger", id: "all" });
    },
    update(next) {
      ctx = { ...ctx, ...next };
      run(applyStart().then(async () => { if (next.view || next.id) await load(); }));
    },
    say(text) {
      const q = String(text || "").trim();
      if (!q || viewOf() !== "ledger") return false;
      v.find = q;
      run(load());
      return true;
    },
    hint: () => "Find how something went",
    unmount() { alive = false; unwatch(); el.removeEventListener("click", click); el.innerHTML = ""; },
  };
}
