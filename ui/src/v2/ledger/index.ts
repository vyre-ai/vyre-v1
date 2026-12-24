// The ledger (Activity): views task and ledger. State lives inside mount; every read and every change goes through ctx.data.
import type { Found, LedgerPage, TaskView } from "./queries.ts";
import { render, type View } from "./render.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";

export type { Surface, SurfaceCtx };
type Kind = View["view"];
const KINDS: Kind[] = ["task", "ledger"];

export function mount(el: HTMLElement, first: SurfaceCtx): Surface {
  let ctx = first;
  let alive = true;
  let sig = "";
  let scrollToChecks = false;
  let unwatch: () => void = () => {};
  const v: View = { view: "task", id: "v2", page: null, task: null, find: "", found: null, past: {}, open: {}, chk: {} };
  const start = () => ctx.start || [];
  /* "all" is what every back button and "Open the full record" ask for: the whole record, not a run of that name */
  const viewOf = (): Kind => (KINDS.includes(ctx.view as Kind) ? (ctx.view as Kind) : ctx.id === "all" ? "ledger" : "task");

  const draw = () => {
    if (!alive) return;
    el.classList.add("v2-ledger");
    for (const k of KINDS) el.classList.toggle("v-" + k, k === v.view);
    el.classList.toggle("dark", ctx.theme === "dark");
    const top = el.scrollTop;
    el.innerHTML = render(v); // standard-ok: render() puts every value through esc()
    el.scrollTop = top;
    if (scrollToChecks) {
      const c = (el as { querySelector?: (s: string) => { offsetTop: number } | null }).querySelector?.(".l-chk");
      if (c) el.scrollTop = c.offsetTop - 24;
      scrollToChecks = false;
    }
  };
  const load = async () => {
    v.view = viewOf(); v.id = ctx.id || "v2";
    const st = start();
    if (v.view === "ledger") {
      v.page = (await ctx.data.get("ledger.page", { start: st })) as LedgerPage;
      v.found = v.find.trim() ? ((await ctx.data.get("ledger.find", { q: v.find })) as Found | null) : null;
    }
    else {
      const pg = (await ctx.data.get("ledger.page", { start: st })) as LedgerPage | null;
      v.task = (await ctx.data.get("ledger.task", { start: st, id: v.id, row: pg?.tasks.find((t) => t.id === v.id) ?? null })) as TaskView | null;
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
