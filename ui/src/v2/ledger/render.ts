// The ledger (Activity) as markup: a state in, a string out. Every value from data goes through esc().
import type { ActRec, CallRow, Check, Found, LedgerPage, ReadsRow, Row, Step, TaskRow, TaskView, Verdict, Who } from "./queries.ts";
import { esc } from "../esc.ts";
import { faceSvg } from "../faces/draw.ts";

const P = (d: string, w = 1.6) => `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I: Record<string, string> = {
  chev: P('<path d="M6 4l4 4-4 4"/>'), ok: P('<path d="M3.5 8.4l2.9 2.9 6-6.6"/>'), fail: P('<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>'),
  undone: P('<path d="M6 3.5L3.2 6.3 6 9.1"/><path d="M3.5 6.3h5.2a3.6 3.6 0 010 7.2H7"/>'), back: P('<path d="M12.5 8H4M7.5 4.5L4 8l3.5 3.5"/>'),
  mark: P('<path d="M4.5 2.8h7v10.4L8 10.6l-3.5 2.6z"/>'), past: P('<circle cx="8" cy="8" r="5.6"/><path d="M8 4.8V8l2.2 1.4"/>'),
};
I["back"] = I["chev"]!; // the back link draws the chevron, turned by the stylesheet
const VW: Record<Verdict, string> = { ok: "Worked", fail: "Failed", undone: "Undone", back: "Sent back" };

export interface View {
  view: "task" | "ledger";
  id: string;
  page: LedgerPage | null;
  task: TaskView | null;
  find: string;
  found: Found | null;
  past: Record<string, boolean>;
  open: Record<string, boolean>;
  chk: Record<string, boolean>;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const low = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const nm = (w: Who, after = false) => (w.was && !after ? `${w.was}, now ${w.name}` : w.name);
const face = (w: Who, s: number) => `<span class="v2-faces" role="img" aria-label="${esc(w.name)}" data-agent="${esc(w.id)}" style="width:${s}px;height:${s}px">${faceSvg(w.id, s)}</span>`;
const bar = (w: number, f: number, u: number) => `<span class="l-bar" aria-hidden="true"><i class="w" style="flex:${w}"></i>${f ? `<i class="f" style="flex:${f * 2.4}"></i>` : ""}${u ? `<i class="u" style="flex:${u * 2.4}"></i>` : ""}</span>`;
const sentence = (n: number, w: number, f: number, u: number) => `${n} call${n === 1 ? "" : "s"}: ${w} worked${f ? `, ${f} failed and ${f === 1 ? "was" : "were"} tried again` : ""}${u ? `, ${u} undone` : ""}`;
const back = (to: string, label: string) => `<button class="l-back" data-la="open" data-kind="ledger" data-k="${to}" title="${label}" aria-label="Back to ${label}">${I["back"]}</button>`;
const kv = (k: string, v: string, cls = "") => `<div class="l-kv ${cls}"><dt>${k}</dt><dd>${v}</dd></div>`;

/* ---------- an act and its seven fields ---------- */
function actBody(a: ActRec): string {
  const vk = { checked: "Checked", confirmed: "Confirmed", contradicted: "Contradicted", unverified: "Not yet checked" }[a.verification.kind];
  const vtext = a.verification.kind === "contradicted" ? esc(a.verification.text) : `<b>${vk}:</b> ${esc(a.verification.text)}`;
  const les = `${a.applied ? `Applied: ${esc(low(a.applied))}` : "Applied: none."}<br>${a.gaveRise ? `Gave rise to: <button class="l-link2" data-la="les" data-k="${esc(a.gaveRise.item)}">${esc(low(a.gaveRise.text))}</button>` : "Gave rise to: none."}`;
  return `<dl class="l-kvs">${kv("Intent", esc(a.intent))}${kv("Inputs", esc(a.inputs))}${kv("Authorization", esc(a.authorization))}${kv("Results", esc(a.results))}${kv("Verification", vtext, a.verification.kind === "contradicted" ? "warn" : "")}${kv("Cost", esc(a.cost))}${kv("Skills", les)}</dl><p class="l-seen">${esc(a.seen)}</p>`;
}
function callRow(v: View, c: CallRow, acts: Record<string, ActRec>): string {
  const rec = c.act ? acts[c.act] : undefined, tag = rec ? "button" : "div";
  const on = !!(c.act && v.open[c.act]);
  const at = rec ? ` data-la="act" data-k="${esc(c.act)}" aria-expanded="${on}"` : "";
  const row = `<${tag} class="l-call v-${c.verdict}${rec && on ? " on" : ""}"${at}><span class="m">${I[c.verdict === "back" ? "undone" : c.verdict]}</span><span class="what">${esc(c.what)}${c.result ? `<span class="res">: ${esc(c.result)}</span>` : ""}</span><span class="app">${esc(c.app)}</span><span class="vd">${VW[c.verdict]}</span><span class="tm">${esc(c.time)}</span></${tag}>`;
  return rec && on ? `<div class="l-act on v-${c.verdict}">${row}${actBody(rec)}</div>` : row;
}
const readsRow = (v: View, r: ReadsRow) => `<div class="l-rd${v.open[r.id] ? " on" : ""}"><button class="l-rrow" data-la="act" data-k="${esc(r.id)}" aria-expanded="${!!v.open[r.id]}"><span class="lead">${esc(r.line)}</span><span class="app">${esc(r.app)}</span><span class="tm">${esc(r.time)}</span><span class="chev">${I["chev"]}</span></button><div class="l-rbody">${r.items.map((x) => `<p>${esc(x)}</p>`).join("")}</div></div>`;
const rowOf = (v: View, r: Row, t: TaskView) => (r.t === "call" ? callRow(v, r, t.acts) : r.t === "reads" ? readsRow(v, r) : `<button class="l-less" data-la="les" data-k="${esc(r.item)}">${I["mark"]}<span><b>Skill changed:</b> ${esc(r.text)} ${esc(r.held)}</span></button>`);

/* ---------- one task ---------- */
export function taskPage(v: View): string {
  const t = v.task;
  if (!t) return `<div class="l-pane"><div class="l-hd">${back("all", "Ledger")}<h1>Nothing here</h1></div></div>`;
  const { worked: w, failed: f, undone: u } = t.tally, n = w + f + u;
  const rows1 = t.steps.length === 1 && !t.steps[0]!.title;
  const head = `<div class="l-hd">${back("all", "Ledger")}<h1>${esc(t.title)}</h1>
    <p><button class="l-who" data-la="open" data-kind="agent" data-k="${esc(t.who.id)}">${face(t.who, 18)}${esc(nm(t.who, !!t.after))}</button><span class="dotsep">·</span><span>${esc(t.when)}</span>${t.goal ? `<span class="dotsep">·</span><button class="l-link" data-la="open" data-kind="goal" data-k="${esc(t.goal.id)}">${esc(t.goal.name)}</button>` : ""}</p></div>`;
  const out = `<div class="l-out"><small>${esc(t.heading)}</small><b>${esc(t.outcome)}</b><div class="l-tally">${bar(w, f, u)}<span>${sentence(n, w, f, u)}${t.shown ? `. The first ${t.shown} are shown.` : ""}</span></div></div>`;
  if (rows1) return `<div class="l-pane">${head}${out}<div class="l-step">${t.steps[0]!.rows.map((r) => rowOf(v, r, t)).join("")}</div></div>`;
  const on = !!v.past[t.id];
  const past = t.past ? `<div class="l-past${on ? " on" : ""}"><button class="l-prow" data-la="past" data-k="${esc(t.id)}" aria-expanded="${on}"><span class="l-ico">${I["past"]}</span><span class="lead">Checked ${t.past.lessons.length} past runs first</span><span class="t">${esc(t.past.at)}</span><span class="chev">${I["chev"]}</span></button>
    <div class="l-pbody"><p class="cap">It looked up how this kind of work went before, and took these lines of its skills. They are checked against each call, not added to every one.</p>${t.past.lessons.map((l) => `<p><span>${esc(l[0])}</span><span>${esc(l[1])}</span></p>`).join("")}</div></div>` : "";
  const steps = t.steps.map((s: Step) => {
    const acts = s.rows.filter((x) => x.t === "call").length;
    return `<section class="l-step"><div class="l-sh">${s.who ? `<button class="l-who" data-la="open" data-kind="agent" data-k="${esc(s.who.id)}">${face(s.who, 20)}</button>` : ""}<span>${esc(s.title)}${s.who?.was ? `<em class="l-by">${esc(nm(s.who))}</em>` : ""}</span><span class="n">${acts} ${acts === 1 ? "act" : "acts"}</span></div>${s.rows.map((r) => rowOf(v, r, t)).join("")}</section>`;
  }).join("");
  const later = t.later.length || t.last ? `<div class="l-later"><div class="l-h">What came back later</div>${t.later.map((x) => `<p><i>${esc(x[0])}</i><span>${esc(x[1])}</span></p>`).join("")}${t.last ? `<p class="last"><i></i><span>${esc(t.last)}</span></p>` : ""}</div>` : "";
  return `<div class="l-pane">${head}${out}${past}${steps}${later}</div>`;
}

/* ---------- skill and connector changes ---------- */
const STATE: Record<string, string> = { held: "Held", testing: "Testing", retired: "Retired" };
function changes(p: LedgerPage): string {
  if (!p.changes.length) return "";
  return `<div class="l-chk"><div class="l-gt">Skills and connectors<span>Lines agents added, and what became of them</span></div>${p.changes.map((c) => `<div class="l-ck"><button class="l-ckr" data-la="les" data-k="${esc(c.item)}"><span>${esc(nm(c.who))} ${esc(c.text.charAt(0).toLowerCase() + c.text.slice(1))} <em>${esc(c.itemName)}, ${esc(c.when)}. ${STATE[c.state]}.</em></span><span class="chev">${I["chev"]}</span></button>${c.state === "retired" ? `<button class="l-txt" data-la="restore" data-k="${esc(c.id)}">Restore</button>` : c.state === "held" ? `<button class="l-txt" data-la="retire" data-k="${esc(c.id)}">Retire</button>` : ""}</div>`).join("")}</div>`;
}

/* ---------- the day ---------- */
function results(v: View): string {
  const q = v.find.trim(); if (!q) return "";
  const k = v.found;
  if (!k) return `<p class="l-empty">Nothing like that in the ledger yet. The agent goes ahead, and writes the first entry.</p>`;
  return `<div class="l-res"><div class="l-rh">How “${esc(k.name)}” went before<span>${k.entries.length} past entries</span></div>
    ${k.entries.map((e) => `<button class="l-call v-${e.verdict}" data-la="open" data-kind="ledger" data-k="${esc(e.task)}"><span class="m">${I[e.verdict === "back" ? "undone" : e.verdict]}</span><span class="what">${esc(e.what)}<span class="res">: ${esc(e.result)}</span></span><span class="app">${esc(e.app)}</span><span class="vd">${VW[e.verdict]}</span><span class="tm">${esc(e.day)}</span></button>`).join("")}
    <div class="l-take"><div class="h">What the agent takes from it</div>${k.take.map((t) => `<p>${esc(t)}</p>`).join("")}</div>
    <p class="l-sees">This is what an agent sees before it acts.</p></div>`;
}
function checks(v: View, cs: Check[]): string {
  if (!cs.length) return "";
  return `<div class="l-chk"><div class="l-gt">How we know<span>Checks nobody has to ask for</span></div>${cs.map((c) => {
    const on = !!v.chk[c.id];
    return `<div class="l-ck${on ? " on" : ""}"><button class="l-ckr" data-la="chk" data-k="${esc(c.id)}" aria-expanded="${on}"><span>${esc(c.line)}</span><span class="chev">${I["chev"]}</span></button>${on ? `<dl class="l-kvs">${c.rows.map((r) => kv(esc(r[0]), esc(r[1]))).join("")}</dl>` : ""}</div>`;
  }).join("")}</div>`;
}
export function ledgerPage(v: View): string {
  const p = v.page; if (!p) return '<div class="l-pane"></div>';
  const today = p.tasks.filter((t: TaskRow) => t.today), tot = today.reduce((a, t) => [a[0]! + t.worked + t.failed + t.undone, a[1]! + t.worked, a[2]! + t.failed, a[3]! + t.undone], [0, 0, 0, 0]) as number[];
  let day = "";
  const rows = p.tasks.map((t) => {
    const h = t.day !== day ? `<div class="l-day">${esc(t.day)}</div>` : ""; day = t.day;
    const n = t.worked + t.failed + t.undone;
    return h + `<button class="l-row" data-la="open" data-kind="ledger" data-k="${esc(t.id)}"><span class="tt"><b>${esc(t.title)}</b><span>${face(t.who, 16)}<em>${esc(nm(t.who, !!t.after))}</em></span></span><span class="gl">${esc(t.goal)}</span><span class="cn">${n} calls${bar(t.worked, t.failed, t.undone)}</span><span class="tm">${esc(t.when)}</span></button>`;
  }).join("");
  return `<div class="l-pane">
    ${today.length ? `<p class="l-sum"><b>Today: ${tot[0]} calls across ${today.length} tasks.</b> ${tot[1]} worked, ${tot[2]} failed and were tried again, ${tot[3]} undone.</p>` : ""}
    <div class="l-find"><div data-res>${results(v)}</div></div>
    ${rows || '<p class="l-empty">Nothing has run yet.</p>'}${checks(v, p.checks)}${changes(p)}</div>`;
}
export function render(v: View): string { return v.view === "ledger" ? ledgerPage(v) : taskPage(v); }
