// The `app` view: the app an agent built on the Leads table. Pipeline (a board), Leads (a table that draws only the rows in view), Replies (drafted answers), Numbers (three charts), and a lead opened in place.
// Not in this slice: Deals, Flow, Calendar, "+ View", Shows, grouping, dragging, Share this app (GAPS.md).
// Every value from data goes through esc(). A reply is sent through `outreach.send`, which is the gate: a held answer is shown as held, never as sent.
import { CastName, castName } from '../cast.ts';
import { esc } from "../esc.ts";
import type { SortSpec, TableColumn, TableOptions, TableRow } from "../table/index.ts";
import { faceSvg } from "../faces/draw.ts";
import type { SurfaceAction, SurfaceData, SurfaceTarget } from "../surface.ts";
import { createExtra } from "./extra.ts";
import type { Extra } from "./extra.ts";
import { STEPS } from "./outreach.ts";
import type { Lead, Mark, OutreachData, ReplyRow, SendResult, Step } from "./outreach.ts";

const P = (d: string, w = 1.6): string => `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = { check: P('<path d="M3.5 8.4l2.9 2.9 6-6.6"/>'), chevR: P('<path d="M6.5 4.5L10 8l-3.5 3.5"/>'), chevL: P('<path d="M9.5 4.5L6 8l3.5 3.5"/>'), chevU: P('<path d="M4.5 9.5L8 6l3.5 3.5"/>'), chevD: P('<path d="M4.5 6.5L8 10l3.5-3.5"/>'),
  filter: P('<path d="M2.5 4h11M4.5 8h7M6.5 12h3"/>'), x: P('<path d="M4 4l8 8M12 4l-8 8"/>'), back: P('<path d="M6.5 4.5L10 8l-3.5 3.5"/>'), send: P('<path d="M8 12.5V3.5M4.5 7L8 3.5 11.5 7"/>'),
  arrow: '<svg class="ic" viewBox="0 0 16 8" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" aria-hidden="true"><path d="M1 4h13M11 1l3 3-3 3"/></svg>' };
const face = (k: string, s = 22): string => `<span class="vf v2-faces" data-agent="${esc(k)}" data-size="${s}" data-state="idle" style="--s:${s}px">${faceSvg(k, s, "idle")}</span>`;

export const age = (m: number | null): string => (m == null ? "Not yet" : m < 2 ? "Now" : m < 60 ? m + " min" : m < 1440 ? Math.round(m / 60) + " h" : m < 2880 ? "Yesterday" : Math.floor(m / 1440) + " d");
const ago = (m: number | null): string => (m == null ? "Not yet" : m < 2 ? "Just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : m < 2880 ? "Yesterday" : Math.round(m / 1440) + " d ago");
const rate = (b: number, a: number): string => { const v = a ? (b / a) * 100 : 0; return (v < 10 ? v.toFixed(1) : String(Math.round(v))) + "%"; };

type Col = "emailed" | "replied" | "interested" | "booked" | "notnow";
const COLS: [Col, string, Step][] = [["emailed", "Emailed", "Emailed"], ["replied", "Replied", "Replied"], ["interested", "Interested", "Interested"], ["booked", "Booked", "Booked"], ["notnow", "Not now", "Not now"]];
const STEPCOL: Record<string, Col> = { Emailed: "emailed", Replied: "replied", Interested: "interested", Booked: "booked", "Call held": "booked", "Not now": "notnow" };
const PEAK: Record<string, number> = { Emailed: 0, Replied: 1, Interested: 2, Booked: 3 };
const FOCUS: Record<string, Col[]> = { emailed: ["emailed", "replied", "interested", "booked"], replied: ["replied", "interested", "booked"], interested: ["interested", "booked"], booked: ["booked"] };
const SPRING = ["2 Mar", "9 Mar", "16 Mar", "23 Mar", "30 Mar"];
const FREE = ["Fri 19 Dec, 11:00", "Mon 22 Dec, 10:00", "Tue 23 Dec, 15:30"];
export const TABS: [string, string][] = [["pipeline", "Pipeline"], ["deals", "Deals"], ["flow", "Flow"], ["calendar", "Calendar"], ["leads", "Leads"], ["replies", "Replies"], ["numbers", "Numbers"]];
const GROUP2 = 4; // the views row has a hairline before Leads
type SortKey = "clinic" | "person" | "role" | "city" | "email" | "step" | "touch";
const LCOLS: [SortKey, string, string][] = [["clinic", "Clinic", "minmax(150px,1.5fr)"], ["person", "Person", "minmax(110px,1.1fr)"], ["role", "Role", "minmax(112px,1fr)"], ["city", "City", "minmax(84px,.8fr)"], ["email", "Email", "76px"], ["step", "Step", "84px"], ["touch", "Last touch", "84px"]];

interface Sent { kind: "sending" | "sent" | "held" | "suppressed" | "failed"; note?: string }

export interface BoardState {
  tab: string;
  data: OutreachData | null;
  card: string | null;
  sort: { k: SortKey; d: 1 | -1 } | null;
  fEmail: Record<string, boolean>;
  fStep: Record<string, boolean>;
  fmenu: boolean;
  rsel: string;
  rthread: boolean;
  sent: Record<string, Sent>;
  drafts: Record<string, string>;
  editing: Record<string, boolean>;
  note: string;
  undo: { lead: string; prev: Partial<Lead> & { step: Step }; text: string } | null;
  wide: Record<string, boolean>;
  stage: string;
  focus: string | null;
  mark: Record<string, number>;
  slotN: number;
  spN: number;
}

export interface BoardHost {
  data: SurfaceData;
  now?(): number;
  act(a: SurfaceAction): void;
  open(t: SurfaceTarget): void;
  changed(): void;
}

export interface Board {
  state: BoardState;
  extra: Extra;
  load(id: string, start: string[]): Promise<void>;
  html(): string;
  press(a: string, d: Record<string, string>): Promise<void>;
  tableOptions(): TableOptions;
  tabs(): string;
}

export function createBoard(h: BoardHost): Board {
  const s: BoardState = { tab: "pipeline", data: null, card: null, sort: { k: "touch", d: 1 }, fEmail: {}, fStep: {}, fmenu: false, rsel: "", rthread: false, sent: {}, drafts: {}, editing: {}, note: "", undo: null, wide: {}, stage: "", focus: null, mark: {}, slotN: 0, spN: 0 };
  let appId = "outreach";
  const byId = (id: string): Lead | undefined => s.data?.leads.find((l) => l.id === id);
  const reply = (id: string): ReplyRow | undefined => s.data?.replies.find((r) => r.id === id);
  const leads = (): Lead[] => s.data?.leads ?? [];
  const needsYou = (l: Lead): boolean => l.step === "Replied" && !!l.price && !s.sent[l.id] && !!reply(l.id);
  const waitingN = (): number => leads().filter(needsYou).length;
  const peakOf = (l: Lead): number => (l.held ? -1 : l.peak != null ? l.peak : PEAK[l.step] ?? -1);
  const sortCards = (a: Lead, b: Lead): number => (needsYou(a) ? 0 : 1) - (needsYou(b) ? 0 : 1) || (a.touch ?? 0) - (b.touch ?? 0) || (a.id < b.id ? -1 : 1);
  const colCards = (c: Col): Lead[] => leads().filter((l) => STEPCOL[l.step] === c).sort(sortCards);

  const x = createExtra({
    data: h.data, appId: () => appId, d: () => s.data!, leads, age, peakOf, act: h.act, changed: h.changed,
    open: (t) => { if (t.kind === "lead") { const l = byId(t.id ?? "") ?? leads().find((y) => s.data?.deals.find((dd) => dd.id === t.id)?.clinic === y.clinic); if (l) { s.tab = "pipeline"; s.card = l.id; h.changed(); } return; } h.open(t as SurfaceTarget); },
  });
  const load = async (id: string, start: string[]): Promise<void> => {
    appId = id;
    const got = (await h.data.get("outreach.get", { id, ...(h.now ? { now: h.now() } : {}) })) as OutreachData;
    if (appId !== id) return; // another app was opened while this one was read
    s.data = got;
    const has = (k: string): boolean => start.includes(k);
    const tab = TABS.find((t) => has(t[0])); if (tab) s.tab = tab[0];
    s.rsel = s.data.replies.find((r) => r.kind === "price")?.id ?? s.data.replies[0]?.id ?? "";
    for (const r of s.data.replies) s.drafts[r.id] = r.d;
    const card = start.find((x) => x.startsWith("card=")); if (card) { const w = card.slice(5).toLowerCase(); s.card = leads().find((l) => l.clinic.toLowerCase().startsWith(w))?.id ?? null; }
    const op = start.find((x) => x.startsWith("open=")); if (op) { s.tab = "leads"; s.card = op.slice(5); }
    if (has("thread")) { s.tab = "replies"; s.rthread = true; }
    const so = start.find((x) => x.startsWith("sort=")); if (so) { s.tab = "leads"; s.sort = { k: so.slice(5) as SortKey, d: 1 }; }
    if (has("filter")) { s.tab = "leads"; s.fmenu = true; }
    const xs = x.state, gs = start.find((t) => t.startsWith("gs=")); if (gs) { s.tab = "deals"; xs.gs = gs.slice(3); xs.dcol = gs.slice(3); }
    const gt = start.find((t) => t.startsWith("gate=")); if (gt) { s.tab = "deals"; const dd = s.data.deals.find((y) => y.id === gt.slice(5)); if (dd) { const nx = ({ demo: "proposal", proposal: "closing", closing: "won" } as Record<string, "proposal" | "closing" | "won">)[dd.col]; if (nx) xs.dg = { id: dd.id, to: nx }; } }
    const nd = start.find((t) => t.startsWith("node=")); if (nd) { s.tab = "flow"; xs.fnode = nd.slice(5); }
    const eg = start.find((t) => t.startsWith("edge=")); if (eg) { s.tab = "flow"; xs.fedge = eg.slice(5).replace("-", ">"); }
    const cl = start.find((t) => t.startsWith("cal=")); if (cl) { s.tab = "calendar"; xs.calsel = cl.slice(4); }
    if (has("emailed")) s.wide["emailed"] = true;
    if (has("notnow")) s.wide["notnow"] = true;
    if (s.data.partial && s.tab !== "leads") s.tab = "pipeline";
    if (has("moved")) { const l = leads().find((x) => x.clinic.startsWith("Valley View")) ?? leads().find((x) => x.step === "Replied" && !x.price); if (l) move(l.id, "notnow", "Moved " + l.clinic + " to Not now.", { k: "spring", on: SPRING[0]! }); }
  };

  /* ---- pipeline ---- */
  const lineOf = (l: Lead): string => {
    const r = reply(l.id);
    if (l.step === "Emailed") return "";
    if (l.step === "Not now") return s.data?.partial ? "" : l.why?.k === "stop" ? "Asked not to be emailed" : "Write again " + (l.why?.on ?? SPRING[0]);
    if (l.held) return `Demo done. ${CastName("dana")} asked for the proposal.`;
    return r ? r.m : s.data?.agent ? `Moved by ${castName("jordan")}` : "";
  };
  const stateOf = (l: Lead): string => {
    const r = reply(l.id), st = s.sent[l.id];
    if (l.step === "Replied" && r) {
      if (st && st.kind === "sent") return `<div class="st ok">${I.check}<span>Answered</span></div>`;
      if (st && st.kind === "held") return `<div class="st wait"><span>Held for approval</span></div>`;
      if (l.price) return `<div class="st wait"><span>Waiting for you: the price for ${l.seats} seats</span></div>`;
      return `<div class="st dr"><span>${CastName("otto")} drafted a reply</span><button class="pb-sd" data-act="qsend" data-id="${esc(l.id)}">Send</button></div>`;
    }
    if (l.held) return `<div class="st slot"><b class="tn">Call held ${esc((l.heldOn ?? "").replace(/, \d\d:\d\d$/, ""))}</b><span>Deal is in Closing</span></div>`;
    if (l.step === "Booked" && l.slot) return `<div class="st slot"><b class="tn">${esc(l.slot)}</b><span>In your calendar</span></div>`;
    return "";
  };
  const cardHTML = (l: Lead, cid: string): string => {
    const line = lineOf(l), st = stateOf(l);
    return `<div class="pb-k${needsYou(l) ? " wait" : ""}" role="button" tabindex="0" data-act="card" data-id="${esc(l.id)}" data-col="${cid}"><div class="nm">${esc(l.clinic)}</div><div class="r2"><span class="who">${esc(l.person)}</span>${s.data?.partial && l.touch == null ? "" : `<span class="ago tn">${age(l.touch)}</span>`}</div>${line ? `<div class="ln">${esc(line)}</div>` : ""}${st}</div>`;
  };
  const li = (t: string, amb = false): string => `<li${amb ? ' class="amb"' : ""}>${t}</li>`;
  const sumHTML = (cid: Col, cards: Lead[]): string => {
    const n = cards.length; let cap = "", lines = "";
    if (cid === "emailed") { cap = "waiting for a reply"; const old = cards.reduce((m, l) => Math.max(m, l.touch ?? 0), 0); const oldest = li(`Oldest: ${Math.floor(old / 1440)} days`); lines = s.data?.partial ? (cards.some((l) => l.touch != null) ? oldest : "") : li(`${s.data?.sentToday ?? 0} sent today`) + li(`Next send <span class="nb">${esc(s.data?.nextSend ?? "")}</span>`) + oldest; }
    else if (cid === "notnow") { cap = "not now"; const st = cards.filter((l) => l.why?.k === "stop").length; lines = s.data?.partial ? "" : li(`Write again in spring: ${n - st}`) + li(`Asked not to be emailed: ${st}`); }
    return `<span class="big tn">${n}</span><span class="cap">${cap}</span><ul class="sm">${lines}</ul>`;
  };
  const flow = (): string => {
    const c = (k: number): number => leads().filter((l) => peakOf(l) >= k).length, N = [c(0), c(1), c(2), c(3)];
    const W: [string, string][] = [["emailed", "emailed"], ["replied", "replied"], ["interested", "interested"], ["booked", "booked"]];
    return `<div class="fl">${W.map(([k, w], i) => `<span class="fl-u"><button class="fl-n${s.focus === k ? " on" : ""}${s.focus && s.focus !== k ? " off" : ""}" data-act="focus" data-k="${k}" aria-pressed="${s.focus === k}"><b class="tn">${N[i]}</b> <span>${w}</span></button>${i < 3 ? `<span class="fl-c">${N[i] ? `<em class="tn">${rate(N[i + 1]!, N[i]!)}</em>` : ""}${I.arrow}</span>` : ""}</span>`).join("")}</div>`;
  };
  const board = (): string => {
    const cols = COLS.map(([id, name]) => ({ id, name, cards: colCards(id), slim: (id === "emailed" || id === "notnow") && !s.wide[id], cnt: undefined as number | undefined, note: "" }));
    for (const c of cols) {
      if (c.id === "replied") { c.cnt = leads().filter((l) => peakOf(l) >= 1).length; c.note = `Showing the ${c.cards.length} still to answer`; }
      if (c.id === "interested") { c.cnt = leads().filter((l) => peakOf(l) >= 2).length; c.note = `Showing the ${c.cards.length} not yet booked`; }
      if (c.id === "booked") { const hd = c.cards.filter((l) => l.held).length; c.cnt = c.cards.length - hd; if (hd) c.note = `Not counted: ${hd} call held, now a deal`; }
    }
    const cur = cols.some((c) => c.id === s.stage) ? s.stage : cols[0]?.id;
    const dim = s.focus ? FOCUS[s.focus] : null;
    const stages = `<div class="pb-st">${cols.map((c) => `<button class="${c.id === cur ? "on" : ""}" data-act="stage" data-col="${c.id}" aria-pressed="${c.id === cur}">${esc(c.name)}<i class="tn">${c.cnt ?? c.cards.length}</i></button>`).join("")}</div>`;
    const colHTML = (c: (typeof cols)[number]): string => {
      const n = c.cnt ?? c.cards.length, on = c.id === cur ? " cur" : "", dm = dim && !dim.includes(c.id) ? " dim" : "";
      if (c.slim) return `<div class="pb-c slim${on}${dm}" data-col="${c.id}"><button class="pb-sl" data-act="widen" data-col="${c.id}"><span class="pb-h"><b>${esc(c.name)}</b>${I.chevR}</span>${sumHTML(c.id, c.cards)}<span class="pb-go">Show the list</span></button></div>`;
      const nar = c.id === "emailed" || c.id === "notnow";
      return `<div class="pb-c${on}${dm}" data-col="${c.id}"><div class="pb-h"><b>${esc(c.name)}</b><span class="tn">${n}</span>${nar ? `<button class="pb-x" data-act="narrow" data-col="${c.id}" aria-label="Narrow ${esc(c.name)}" title="Narrow ${esc(c.name)}">${I.chevL}</button>` : ""}</div>${c.note ? `<div class="pb-n">${esc(c.note)}</div>` : ""}<div class="pb-l" data-sc="pl-${c.id}">${n ? c.cards.map((l) => cardHTML(l, c.id)).join("") : '<div class="pb-e">Nothing here</div>'}</div></div>`;
    };
    const note = s.undo ? `<div class="ap-note"><span>${esc(s.undo.text)}</span><button class="ap-ql" data-act="undomove">Undo</button></div>` : s.note ? `<div class="ap-note"><span>${esc(s.note)}</span></div>` : "";
    return `<div class="pbw">${note}${flow()}${stages}<div class="pb${cols.filter((c) => c.slim).length >= 3 ? " s3" : ""}" data-sc="pb">${cols.map(colHTML).join("")}</div></div>`;
  };

  /* ---- leads ---- */
  const rows = (): Lead[] => {
    const fe = Object.keys(s.fEmail).some((k) => s.fEmail[k]), fs = Object.keys(s.fStep).some((k) => s.fStep[k]);
    const r = leads().filter((l) => (!fe || s.fEmail[l.email]) && (!fs || s.fStep[l.step]));
    return r;
  };
  const leadsView = (): string => {
    const all = rows(), nf = Object.values(s.fEmail).filter(Boolean).length + Object.values(s.fStep).filter(Boolean).length;
    const cnt = (k: "email" | "step", v: string): number => leads().filter((l) => l[k] === v).length;
    const fm = s.fmenu ? `<div data-closes='[data-act="fmenu"]' class="ap-pop" style="top:38px;right:0"><div class="ap-mh">Email</div>${["Verified", "Risky"].map((v) => `<button class="ap-mi" data-act="ftog" data-g="email" data-v="${v}"><span class="tk">${s.fEmail[v] ? I.check : ""}</span><span>${v}</span><span class="ct">${cnt("email", v)}</span></button>`).join("")}<div class="ap-ms"></div><div class="ap-mh">Step</div>${STEPS.map((v) => `<button class="ap-mi" data-act="ftog" data-g="step" data-v="${v}"><span class="tk">${s.fStep[v] ? I.check : ""}</span><span>${v}</span><span class="ct">${cnt("step", v)}</span></button>`).join("")}${nf ? `<div class="ap-ms"></div><button class="ap-mi" data-act="fclear"><span class="tk"></span><span>Clear</span></button>` : ""}</div>` : "";
    const sc = s.sort ? LCOLS.find((c) => c[0] === s.sort!.k) : undefined, sl = sc ? sc[1] : "";
    const dirw = !s.sort ? "" : s.sort.k === "touch" ? (s.sort.d > 0 ? ", newest first" : ", oldest first") : s.sort.d > 0 ? ", A to Z" : ", Z to A";
    const lab = all.length === leads().length ? (s.sort ? "Sorted by " + sl + dirw : "Not sorted") : all.length + " of " + leads().length;
    return `<div class="lt"><div class="lt-bar"><span class="lt-n">${esc(lab)}</span><div style="position:relative"><button class="lt-f${s.fmenu || nf ? " on" : ""}" data-act="fmenu" aria-expanded="${s.fmenu}">${I.filter}<span>Filter</span>${nf ? `<b>${nf}</b>` : ""}</button>${fm}</div></div>
      <div class="lt-host" data-table-host></div></div>`;
  };

  /* ---- the thread of a lead, and Otto's draft ---- */
  const draftBox = (r: ReplyRow): string => {
    const i = r.id, st = s.sent[i], body = s.drafts[i] ?? r.d;
    return `<div class="rt-d" data-agent="otto"><div class="h">${face("otto", 22)}<span><b>${CastName("otto")}\u2019s draft</b>, read and checked</span></div>
      ${s.editing[i] ? `<textarea data-draft data-id="${esc(i)}" aria-label="The answer">${esc(body)}</textarea>` : `<div class="tx">${esc(body)}</div>`}
      ${r.kind === "price" ? '<div class="why amb">This one asks about price, so it waits for you.</div>' : ""}
      ${st && st.kind === "held" ? `<div class="why amb">Held for approval. Nothing was sent.${st.note ? " " + esc(st.note) : ""}</div>` : ""}${st && st.kind === "suppressed" ? `<div class="why amb">Not sent.${st.note ? " " + esc(st.note) : ""} Nothing went out.</div>` : ""}${st && st.kind === "failed" ? `<div class="why amb">This did not send. Nothing else was affected.</div>` : ""}
      <div class="acts"><button class="ap-b pri" data-act="send" data-id="${esc(i)}">${I.send}Send</button><button class="ap-b" data-act="redit" data-id="${esc(i)}">${s.editing[i] ? "Done" : "Edit"}</button></div></div>`;
  };
  const threadBody = (l: Lead): string => {
    const r = reply(l.id), f = l.person.split(" ")[0] ?? l.person, st = s.sent[l.id];
    const subj = l.ver === "Subject B" ? "Quick question about scheduling" : "Fewer no-shows at " + l.clinic;
    let out = !s.data?.agent ? "" : `<div class="rt-m mira"><div class="by"><b>${CastName("mira")}</b><span>${esc(l.sentOn)}</span></div><div class="sj">${esc(subj)}</div><div class="tx q">${esc("Hi " + f + `, I am ${castName("mira")}, an AI agent working with ${castName("jordan")} Lee at ${castName("northwind")}. ${CastName("northwind")} texts patients before a visit so fewer miss it. Would ten minutes on a call be worth your time?`)}</div></div>`;
    const text = r ? r.m : l.step === "Not now" && !s.data?.partial ? (l.why?.k === "stop" ? "Please remove me from your list." : "Not right now. Can you try again in March?") : "";
    if (text) out += `<div class="rt-m"><div class="by"><b>${esc(l.person)}</b><span>${age(r ? r.t : l.touch)}</span></div><div class="tx">${esc(text)}</div></div>`;
    if (r && st && st.kind === "sent") out += `<div class="rt-m me"><div class="by"><b>${CastName("jordan")}, from Instantly</b><span>Sent</span></div><div class="tx">${esc(s.drafts[l.id] ?? r.d)}</div></div>`;
    else if (r && l.step === "Replied") out += draftBox(r);
    if (r && r.auto && l.step !== "Replied") out += `<div class="rt-a">${I.check}<span>${esc(r.auto)}</span></div>`;
    if (l.step === "Not now" && !s.data?.partial) out += `<div class="rt-a">${I.check}<span>${l.why?.k === "stop" ? "On the Do not contact list." : `${CastName("mira")} writes again on ` + esc(l.why?.on ?? SPRING[0]!) + "."}</span></div>`;
    if (l.held) out += `<div class="rt-a">${I.check}<span>The demo call was held on ${esc(l.heldOn ?? "")}. The deal is in Closing on the Deals board.</span></div>`;
    if (l.step === "Emailed") out += '<div class="rt-a q"><span>No reply yet.</span></div>';
    return out;
  };
  const pw = (to: string, t: string): string => `<button class="pw" data-act="mv" data-to="${to}">${t}</button>`;
  const nextStep = (l: Lead): string => {
    const c = STEPCOL[l.step];
    /* nothing is booked or written from here when only the records were read: the buttons move the lead */
    const book = s.data?.partial ? "Move to Booked" : "Book a call";
    if (c === "replied") return `${l.price && !s.sent[l.id] ? "Send the answer first. " : ""}${pw("interested", "Move to Interested")}, ${pw("booked", book)} or ${pw("notnow", "Not now")}.`;
    if (c === "interested") return `${pw("booked", book)} or ${pw("notnow", "Not now")}.`;
    if (c === "booked") return `${pw("interested", "Move back to Interested")} or ${pw("notnow", "Not now")}.`;
    if (c === "emailed") return `Nothing to answer yet. ${pw("notnow", "Not now")} if they asked to stop.`;
    return `${pw("emailed", s.data?.partial ? "Move back to Emailed" : "Write again now")}.`;
  };
  const gateLine = (l: Lead): string => {
    if (!s.data?.agent) return "";
    if (l.held) return "The demo call was held on " + (l.heldOn ?? "") + ". The deal is in Closing on the Deals board.";
    if (l.step === "Booked") return "Booked. The call time is in your calendar.";
    if (l.step === "Not now") return "";
    if (l.step === "Interested") return `To be Booked it needs a call time. ${CastName("otto")} sent the booking link ${ago(l.touch)}.`;
    if (l.step === "Replied") return `To be Booked it needs a call time. ${CastName("mira")} sends the booking link once they are interested.`;
    return "To be Booked it needs a call time. Nothing to book until they reply.";
  };
  const cardOpen = (): string => {
    const l = s.card ? byId(s.card) : undefined; if (!l) return "";
    const note = s.undo && s.undo.lead === l.id ? `<div class="cd-u"><span>${esc(s.undo.text)}</span><button class="ap-ql" data-act="undomove">Undo</button></div>` : "";
    const facts = ([["Stage", l.step], ["Email", l.email], ["Last touch", s.data?.partial && l.touch == null ? "" : age(l.touch)], ["Version", l.ver]] as [string, string][]).filter(([, v]) => v);
    const under = [esc(l.city), l.seats ? `${l.seats} seats` : "", l.found ? `<span class="nb">${esc(l.found)}</span>` : ""].filter(Boolean).join(" · ");
    const gl = gateLine(l);
    return `<div class="cd-sc" data-act="cdscrim"><div data-closes class="cd" role="dialog" aria-modal="true" aria-label="${esc(l.clinic)}"><header class="cd-h"><div class="t"><h3>${esc(l.clinic)}</h3><p>${esc([l.person, l.role].filter(Boolean).join(", "))}</p><p class="b">${under}</p></div><button class="ap-ib" data-shut data-act="cdclose" aria-label="Close" title="Close">${I.x}</button></header>
      <div class="cd-b" data-sc="cd"><div class="cd-t">${threadBody(l)}${gl ? `<p class="cd-g">${esc(gl)}</p>` : ""}</div><aside class="cd-f">${note}<dl>${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl><div class="cd-n"><span class="k">Next step</span><p>${nextStep(l)}</p></div><button class="cd-rec" data-act="rec">Open in Files</button></aside></div></div></div>`;
  };

  /* ---- replies ---- */
  const repliesView = (): string => {
    const d = s.data!, sel = reply(s.rsel) ?? d.replies[0]; if (!sel) return '<div class="rp"></div>';
    const sl = byId(sel.id);
    const list = d.replies.map((r) => { const ld = byId(r.id); return `<button class="rp-i${r.id === sel.id ? " on" : ""}" data-act="rsel" data-id="${esc(r.id)}"${r.id === sel.id ? ' aria-current="true"' : ""}><div class="r1"><span class="nm">${esc(r.name)}</span><span class="tm tn">${age(r.t)}</span></div><div class="cl">${esc(r.clinic)}</div><div class="sn">${esc(r.s)}</div>${ld && needsYou(ld) ? '<div class="wf">Waiting for you</div>' : ""}</button>`; }).join("");
    const w = waitingN();
    const thread = `<div class="rp-t" data-sc="rt"><button class="rt-back" data-act="rback">${I.back}Replies</button><div class="rt-top"><div><h3>${esc(sel.name)}</h3><p>${esc(sel.role)}, ${esc(sel.clinic)}  ·  ${esc(sel.email)}</p></div></div><div class="rt-th">${sl ? threadBody(sl) : ""}</div></div>`;
    return `<div class="rp${s.rthread ? " th" : ""}"><div class="rp-l" data-sc="rl"><div class="rp-lh"><span>${d.replies.length} replies</span><span>${w ? w + " waiting for you" : "Nothing waiting for you"}</span></div>${list}</div>${thread}</div>`;
  };

  /* ---- numbers ---- */
  const mkn = (c: string, k: number): string => `<span class="mk${s.mark[c] === k ? " on" : ""}" role="button" tabindex="0" data-act="mk" data-c="${c}" data-k="${k}">${k}</span>`;
  const notes = (c: string, arr: string[]): string => `<ol class="mn">${arr.map((m, i) => `<li><button class="${s.mark[c] === i + 1 ? "on" : ""}" data-act="mk" data-c="${c}" data-k="${i + 1}" aria-pressed="${s.mark[c] === i + 1}"><i>${i + 1}</i><span>${esc(m)}</span></button></li>`).join("")}</ol>`;
  const numbersView = (): string => {
    const n = s.data!.numbers, mx = Math.max(48, ...n.days);
    const bars = n.days.map((v, i) => { const m = n.marks.bars.findIndex((b: Mark) => b.at === i); return `<div class="col${v === 0 ? " z" : ""}${i === n.days.length - 1 ? " td" : ""}" data-day="${i}"><div class="bar" style="height:${(v / mx) * 100}%"></div>${m >= 0 ? `<span class="mkw" style="bottom:calc(${(v / mx) * 100}% + 8px)">${mkn("bars", m + 1)}</span>` : ""}<i>${esc(n.dayN[i] ?? "")}</i></div>`; }).join("");
    const gl = [0, 20, 40].map((v) => `<div class="gl" style="bottom:${22 + (v / mx) * (150 - 22)}px"><span>${v}</span></div>`).join("");
    const hb = n.versions.map(([nm, v], i) => { const m = n.marks.vers.findIndex((b: Mark) => b.at === i); return `<div class="row${i === 0 ? " best" : ""}"><span class="l"><span>${esc(nm)}</span>${m >= 0 ? mkn("vers", m + 1) : ""}</span><div class="trk"><div class="fill" style="width:${(v / 10) * 100}%"></div></div><span class="v tn">${v.toFixed(1)}%</span></div>`; }).join("");
    const kmx = 10, dp = n.kinds.map(([nm, v], i) => { const m = n.marks.kinds.findIndex((b: Mark) => b.at === i); return `<div class="col${i === 0 ? " best" : ""}"><div class="stem" style="height:${(v / kmx) * 100}%"></div><div class="dot" style="bottom:${(v / kmx) * 100}%"></div><div class="vl" style="bottom:${(v / kmx) * 100}%"><span class="tn">${v % 1 ? v.toFixed(1) : v}%</span>${m >= 0 ? mkn("kinds", m + 1) : ""}</div><i>${esc(nm)}</i></div>`; }).join("");
    const dgl = [0, 5, 10].map((v) => `<div class="gl" style="bottom:${24 + (v / kmx) * (150 - 6 - 24)}px"><span>${v}%</span></div>`).join("");
    return `<div class="nm-g">
      <div class="nm-c wd" data-agent="mira"><div class="nm-t">Emails sent a day</div><div class="nm-big"><b class="tn">${n.total}</b><span>in ${n.days.length} days</span></div><div class="nm-p"><div class="bd">${gl}<div class="cols">${bars}</div></div></div>${notes("bars", n.marks.bars.map((m: Mark) => m.label + ": " + m.text))}</div>
      <div class="nm-c"><div class="nm-t">Reply rate by email</div><div class="nm-p"><div class="hb">${hb}</div></div>${notes("vers", n.marks.vers.map((m: Mark) => m.text))}</div>
      <div class="nm-c" data-agent="sage"><div class="nm-t">Reply rate by kind of clinic</div><div class="nm-p"><div class="dp">${dgl}<div class="cols">${dp}</div></div></div>${notes("kinds", n.marks.kinds.map((m: Mark) => m.text))}</div></div>`;
  };

  /** The Leads grid is the shared table (ui/src/v2/table): this is what it is given. Sorting and finding are the table's; the Filter menu narrows the rows first. */
  const tableOptions = (): TableOptions => {
    const cols: TableColumn[] = [
      { key: "clinic", title: "Clinic", width: "minmax(150px,1.5fr)", min: 150 },
      { key: "person", title: "Person", width: "minmax(110px,1.1fr)", min: 110, drop: 1 },
      { key: "role", title: "Role", width: "minmax(112px,1fr)", min: 112, drop: 3 },
      { key: "city", title: "City", width: "minmax(84px,.8fr)", min: 84, drop: 4 },
      { key: "email", title: "Email", width: "96px", min: 96, drop: 2 },
      { key: "step", title: "Step", width: "108px", min: 108, drop: 1 },
      { key: "touch", title: "Last touch", kind: "number", width: "108px", min: 108, drop: 1, format: (v) => (typeof v === "number" ? age(v) : s.data?.partial ? "" : "Not yet") },
    ];
    const trows: TableRow[] = rows().map((l) => ({ id: l.id, clinic: l.clinic, person: l.person, role: l.role, city: l.city, email: l.email, step: l.step, touch: l.touch }));
    return {
      label: "Leads", columns: cols, rows: trows, sort: s.sort ? { key: s.sort.k, dir: s.sort.d } : null, emptyText: "No leads yet.", noMatchText: "No leads match.",
      onSort: (sp: SortSpec | null) => { s.sort = sp ? { k: sp.key as SortKey, d: sp.dir } : null; h.changed(); },
      onOpen: (r: TableRow) => { s.card = r.id; s.fmenu = false; h.changed(); },
    };
  };

  const tabs = (): string => {
    const w = waitingN();
    return `<div class="ap-hd"><div class="ap-tabs" role="tablist">${TABS.filter(([k]) => !s.data?.partial || k === "pipeline" || k === "leads").map(([k, t]) => (k === TABS[GROUP2]![0] ? '<i class="ap-vs"></i>' : "") + `<button class="ap-tab${s.tab === k ? " on" : ""}" role="tab" aria-selected="${s.tab === k}" data-act="tab" data-k="${k}">${esc(t)}</button>`).join("")}</div><div class="ap-r">${w && s.tab !== "replies" ? `<span class="ap-wy">${w} waits for you</span>` : ""}${s.data?.partial ? "" : '<span class="ap-lv"><b>Live.</b></span>'}</div></div>`;
  };
  const html = (): string => {
    if (!s.data) return "";
    const body = s.tab === "deals" ? x.deals() : s.tab === "flow" ? x.flow() : s.tab === "calendar" ? x.calendar() : s.tab === "leads" ? leadsView() : s.tab === "replies" ? repliesView() : s.tab === "numbers" ? numbersView() : board();
    const fit = s.tab === "numbers" ? "" : " fit";
    return `${tabs()}<div class="ap-body${fit}" data-sc="bd">${body}${s.card && s.tab !== "replies" && s.tab !== "numbers" ? cardOpen() : ""}</div>`;
  };

  /* ---- moves and sends ---- */
  /** An effect whose failure is a result, not a crash. */
  const fire = async (a: string, input: unknown): Promise<boolean> => { try { return ((await h.data.act(a, input)) as { ok?: boolean }).ok !== false; } catch { return false; } };
  const move = (id: string, to: Col, text: string, why?: Lead["why"], slot?: string): void => {
    const l = byId(id); if (!l) return;
    const from = STEPCOL[l.step]; if (from === to) return;
    const prev = { step: l.step, touch: l.touch, ...(l.slot ? { slot: l.slot } : {}), ...(l.why ? { why: l.why } : {}), ...(l.peak != null ? { peak: l.peak } : {}) };
    const target = COLS.find((c) => c[0] === to)![2];
    const pk = Math.max(peakOf(l), PEAK[target] ?? -1); if (pk >= 0) l.peak = pk;
    l.step = target;
    /* from the records alone a move changes the step and nothing else: no call time, no date to write again, no Undo */
    if (s.data?.partial) s.note = text;
    else {
      l.touch = 1;
      if (to === "booked") l.slot = slot ?? l.slot ?? FREE[s.slotN++ % FREE.length]!;
      if (to === "notnow") l.why = why ?? { k: "spring", on: SPRING[s.spN++ % 5]! };
      s.undo = { lead: id, prev, text };
    }
    h.act({ type: "move", lead: id, id, from, to });
  };
  const doMove = async (id: string, to: Col): Promise<void> => {
    const l = byId(id); if (!l) return;
    const target = COLS.find((c) => c[0] === to)!;
    const before = JSON.stringify({ step: l.step, touch: l.touch, slot: l.slot, why: l.why, peak: l.peak });
    move(id, to, "Moved " + l.clinic + " to " + target[1] + ".");
    h.changed();
    let ok = true;
    try { ok = ((await h.data.act("outreach.move", { id: appId, lead: id, to, ...(l.why ? { why: l.why } : {}), ...(l.slot ? { slot: l.slot } : {}) })) as { ok?: boolean }).ok !== false; } catch { ok = false; }
    if (!ok && (s.data?.partial || s.undo?.lead === id)) { Object.assign(l, JSON.parse(before)); s.undo = null; s.note = "It could not be moved. Nothing was changed."; h.changed(); }
  };
  const doSend = async (rid: string): Promise<void> => {
    const r = reply(rid), l = byId(rid); if (!r || !l || s.sent[rid]) return;
    s.sent[rid] = { kind: "sending" }; s.editing[rid] = false; h.changed();
    try {
      const res = (await h.data.act("outreach.send", { id: appId, reply: rid, body: s.drafts[rid] ?? r.d })) as SendResult;
      s.sent[rid] = { kind: res.status === "held" ? "held" : res.status === "suppressed" ? "suppressed" : "sent", ...(res.note ? { note: res.note } : {}) };
      if (res.status === "held" || res.status === "suppressed") { /* nothing went out: the lead stays where it is */ }
      else { h.act({ type: "send", id: rid, lead: rid }); if (r.dnc && l.step === "Replied") move(rid, "notnow", "Sent. Moved " + l.clinic + " to Not now.", { k: "stop" }); }
    } catch { s.sent[rid] = { kind: "failed" }; }
  };

  const press = async (a: string, d: Record<string, string>): Promise<void> => {
    const id = d["id"] ?? "", k = d["k"] ?? "";
    switch (a) {
      case "tab": s.tab = k; s.fmenu = false; s.rthread = false; s.card = null; break;
      case "card": case "row": s.card = id; s.fmenu = false; break;
      case "cdclose": case "cdscrim": s.card = null; break;
      case "focus": s.focus = s.focus === k ? null : k; break;
      case "stage": s.stage = d["col"] ?? ""; break;
      case "widen": s.wide[d["col"] ?? ""] = true; s.stage = d["col"] ?? ""; break;
      case "narrow": s.wide[d["col"] ?? ""] = false; break;
      case "mv": if (s.card) { await doMove(s.card, (d["to"] ?? "") as Col); return; } break;
      case "undomove": {
        const u = s.undo; if (!u) break; const l = byId(u.lead); if (!l) break;
        delete l.slot; delete l.why; delete l.peak; Object.assign(l, u.prev); s.undo = null; h.changed();
        if (!(await fire("outreach.undo", { id: appId, lead: u.lead }))) s.note = "It is put back here. Records is the truth on the next load.";
        break;
      }
      case "qsend": case "send": await doSend(id); return;
      case "redit": s.editing[id] = !s.editing[id]; break;
      case "rsel": s.rsel = id; s.rthread = true; break;
      case "rback": s.rthread = false; break;
      
      case "fmenu": s.fmenu = !s.fmenu; break;
      case "ftog": { const m = d["g"] === "email" ? s.fEmail : s.fStep; m[d["v"] ?? ""] = !m[d["v"] ?? ""]; break; }
      case "fclear": s.fEmail = {}; s.fStep = {}; break;
      case "mk": s.mark[d["c"] ?? ""] = s.mark[d["c"] ?? ""] === Number(k) ? 0 : Number(k); break;
      case "rec": h.open({ kind: "data", view: "table", id: "leads", ...(s.card ? { row: s.card } : {}) } as SurfaceTarget); return;
      default: if (await x.press(a, d)) return; return;
    }
    h.changed();
  };
  return { state: s, extra: x, load, html, press, tableOptions, tabs };
}
