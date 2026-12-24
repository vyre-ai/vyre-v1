import type { Dyn } from "./dyn.ts";
// Usage (rule L59, DESIGN-kernel.md): the week's real spend, by project and by tool; subscriptions listed with no dollars; then the person's own time.
// New in 2.0, so there is no prototype module; it is drawn in Settings' own form (one 720 px column, a sentence for each fact) with the classes of settings.css.
// Zero is never shown: a project or tool that cost nothing is not listed, and with no spend at all the page says one line.
import type { Surface, SurfaceCtx } from "../surface.ts";
import { cleanDeep, esc as E } from "./esc.ts";

export interface UsageLine { id: string; name: string; usd: number; estimated?: boolean }
export interface UsageWeek {
  /** "Mon 14 Dec to Sun 20 Dec", worded by the product */
  label: string;
  total: number;
  /** a limit the person set, or null */
  budget: number | null;
  byProject: UsageLine[];
  byTool: UsageLine[];
  /** accounts on a plan: named, never priced */
  subscriptions: { id: string; name: string; note: string }[];
  /** the person's own minutes, by project; measured in one place and shown only here */
  time: { total: number; byProject: { id: string; name: string; minutes: number }[] };
}

const money = (n: number) => "$" + (n >= 100 ? Math.round(n).toLocaleString("en-US") : n.toFixed(2).replace(/\.00$/, ""));
const hm = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`);
const L = (html: string, cls = "") => `<p class="vs-l${cls ? " " + cls : ""}">${html}</p>`;
const sub = (t: string) => `<p class="vs-sub">${t}</p>`;
const word = (t: string, id: string, kind: string) => `<button class="vs-w" data-a="open" data-kind="${kind}" data-id="${E(id)}">${E(t)}</button>`;

/** The page, as one string. Pure, so a test can read it. */
export function usagePage(u: UsageWeek): string {
  const spent = u.total > 0;
  const proj = u.byProject.filter((x) => x.usd > 0), tool = u.byTool.filter((x) => x.usd > 0);
  const total = spent ? L(`${E(u.label)}: ${money(u.total)}${u.budget ? ` of ${money(u.budget)}` : ""}.`) : L(`${E(u.label)}: nothing was spent.`, "g");
  const byP = proj.length ? sub("By project") + proj.map((x) => L(`${word(x.name, x.id, "project")} ${money(x.usd)}${x.estimated ? ' <span class="vs-g">estimated</span>' : ""}`)).join("") : "";
  const byT = tool.length ? sub("By tool") + tool.map((x) => L(`${E(x.name)} ${money(x.usd)}${x.estimated ? ' <span class="vs-g">estimated</span>' : ""}`)).join("") : "";
  const subs = u.subscriptions.length ? sub("On a plan") + u.subscriptions.map((s) => L(`${E(s.name)}. <span class="vs-g">${E(s.note)}</span>`)).join("") : "";
  const time = sub("Your time") + (u.time.total > 0
    ? L(`You spent ${hm(u.time.total)} this week.`) + u.time.byProject.filter((x) => x.minutes > 0).map((x) => L(`${word(x.name, x.id, "project")} ${hm(x.minutes)}`, "g")).join("")
    : L("No time measured yet this week.", "g"));
  return `<main class="vg-page vs-page"><section class="vs-blk"><div class="vs-sec">${total}${byP}${byT}${subs}${time}</div></section></main>`;
}

export function mountUsage(el: Dyn, ctx0: SurfaceCtx): Surface {
  let ctx = ctx0, gone = false;
  const ac = new AbortController();
  el.classList.add("v2", "v2-settings");
  el.setAttribute("data-theme", ctx.theme);
  el.addEventListener("click", (e: Dyn) => {
    const b = e.target.closest("[data-a]");
    if (b && b.dataset.a === "open") ctx.onOpen({ kind: b.dataset.kind, id: b.dataset.id });
  }, { signal: ac.signal });
  ctx.data.get("usage.week").catch(() => null).then((u: Dyn) => { if (!gone) el.innerHTML = u ? usagePage(cleanDeep(u) as UsageWeek) : `<main class="vg-page vs-page">$<section class="vs-blk"><div class="vs-sec">${L("Spending could not be loaded.", "g")}</div></section></main>`; }); // standard-ok: usagePage escapes every value with E and cleanDeep cleans the data first
  return {
    update(c) { ctx = { ...ctx, ...c } as SurfaceCtx; el.setAttribute("data-theme", ctx.theme); },
    hint: () => "Ask about what was spent",
    unmount() { gone = true; ac.abort(); el.innerHTML = ""; el.classList.remove("v2", "v2-settings"); },
  };
}
