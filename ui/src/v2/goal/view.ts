// The goal's screens as markup, written from the data and the surface's own state. Same DOM and class names as the prototype (prototypes/next-goal/goal.js).
// Every value that comes from data goes through esc(); the few literals here are static.
import { crewRow, crewSheet, type Crew } from "./crew.ts";
import { stillAsks } from "../../../../lib/goal-allows.ts";
import { money } from "../money.ts";
import { pauseLine } from "../pause.ts";
import { whoName } from "../../../../lib/who.ts";
import { esc } from "../esc.ts";
import { activityPage } from "./activity.ts";
import { draftHtml, stuckHtml, yoursHtml } from "./cards.ts";
import { face, person } from "./faces.ts";
import type { Activity, Board, BoardLine, GoalSnap, Note, Piece, WhoId } from "./queries.ts";

export type Tab = "overview" | "plan" | "board" | "activity";

/** What the surface itself remembers while it is mounted. */
export interface Ui {
  tab: Tab;
  open: Record<string, boolean>;
  planOpen: Record<string, boolean>;
  /** the words of the plan sentence as edited; null until the person types */
  n: string | null;
  date: string | null;
  started: boolean;
  /** the index of the rule being edited, or -1 */
  edit: number;
  /** "money" while the budget is being edited, "number" while the goal's own number is, else "" */
  budEdit: string;
  /** the history is being read further back, or could not be read */
  history: "" | "busy" | "failed";
  /** why the last Pause or Carry on was refused, in one sentence */
  notice?: string;
  /** a line for the board that could not be saved, back in its field */
  line?: string;
  /** the `capped` start token: spent shows as the whole budget */
  capped: boolean;
  /** the sheet of who is on the project is open; the one being added; why adding failed */
  crew: boolean;
  adding: string;
  crewFailed: string;
  /** pieces assigned in this session, so the plan says where the work stands */
  moved: Record<string, boolean>;
}

export interface Data {
  /** who is on the goal's project; none until read, or for a goal with no project */
  crew?: Crew | null;
  snap: GoalSnap;
  /** the host clock at the last paint */
  now?: number;
  pieces: Piece[];
  notes: Record<WhoId, Note[]>;
  board: Board;
  /** the history, once the Activity tab was opened */
  act?: Activity;
  /** who is reading */
  me: WhoId;
  /** the names of the people in the Space */
  people: Record<WhoId, string>;
}

export const newUi = (): Ui => ({ tab: "overview", open: {}, planOpen: {}, n: null, date: null, started: false, edit: -1, budEdit: "", history: "", capped: false, moved: {}, crew: false, adding: "", crewFailed: "" });

const P = (d: string, w = 1.6): string => `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  chev: P('<path d="M6 4l4 4-4 4"/>'),
  edit: P('<path d="M11.2 2.6l2.2 2.2L6 12.2H3.8V10z"/>'),
  lock: P('<rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5.2a2.5 2.5 0 015 0V7"/>'),
  check: P('<path d="M3.5 8.4l2.9 2.9 6-6.6"/>'),
};

/** The dollars a person typed ("$1,000", "0.50"). Null when it is not clearly an amount, so a budget is never set by a guess. */
export const typedDollars = (text: string): number | null => {
  const t = text.trim().replace(/^\$\s*/, "");
  if (!/^(\d+|\d{1,3}(,\d{3})+)?(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t.replaceAll(",", ""));
  return n > 0 ? n : null;
};
/** The number a person typed for a goal they count themselves ("1,200", "0"). Null when it is not clearly a number. */
export const typedNumber = (text: string): number | null => {
  const t = text.trim();
  return /^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(t) ? Number(t.replaceAll(",", "")) : null;
};
const up = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
const lo = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
const act = (a: string, k: string): string => `data-ga="${esc(a)}" data-k="${esc(k)}"`;

export const nameOf = (d: Data, k: WhoId): string => whoName(k, d.snap.names[k]);
const whoFace = (d: Data, k: WhoId, s = 24): string => (k === d.snap.owner ? person(s, nameOf(d, k)) : face(k, s, "idle", nameOf(d, k)));

/** What shows as spent: the `capped` token makes it the whole budget. */
export const spentNow = (d: Data, ui: Ui): number => (ui.capped && d.snap.budget ? d.snap.budget : d.snap.spent);
export const isCapped = (d: Data, ui: Ui): boolean => d.snap.budget !== null && spentNow(d, ui) >= d.snap.budget;
/** "$212 of $600", or "$212" when no budget is set; empty while nothing real was spent (L59). */
export const spentLine = (d: Data, ui: Ui): string => {
  const s = spentNow(d, ui);
  if (s <= 0) return "";
  return d.snap.budget !== null ? `${money(s)} of ${money(d.snap.budget)}` : money(s);
};

/** One mark for each while they can be told apart, else one bar filled as far as it got. */
const MARKS = 20;
const bar = (n: number, got: number, say = ""): string => `<span class="g-marks" role="img" aria-label="${got} of ${n}${say}"><i><u style="width:${Math.min(100, Math.max(got > 0 ? 1 : 0, Math.round((got / n) * 100)))}%"></u></i></span>`;
const marks = (n: number, got: number, say = ""): string => n > MARKS ? bar(n, got, say) : `<span class="g-marks" role="img" aria-label="${got} of ${n}${say}">${Array.from({ length: n }, (_, i) => `<i${i < got ? ' class="on"' : ""}></i>`).join("")}</span>`;
/** A countdown is drawn as how far it came from its start; without a start there is nothing to draw. */
const came = (s: GoalSnap): string => (s.count?.total ? marks(s.count.total, s.count.done ?? 0, " done") : "");
const pace = (s: GoalSnap): string => (s.ended ? `${s.ended}.` : `Day ${s.day} of ${s.days}. ${s.pace}`);
const days = (s: GoalSnap): string => (s.ended ? `${s.started}.` : `Day ${s.day} of ${s.days}. Ends ${s.endsOn}.`);

/** Beside every sentence that says the budget is used up: it opens the amount on the Plan, ready to type. */
const raiseBtn = `<button class="g-tx" ${act("edbud", "money")}>Raise the budget</button>`;

/* ---------- tile ---------- */
export function tile(d: Data, ui: Ui): string {
  const s = d.snap;
  const shown = s.now.slice(0, 6);
  const lines = shown.map((n, i) => `<span class="lv-l${i === 0 ? " on" : ""}" style="--i:${i};--n:${shown.length}" data-i="${i}"><b>${esc(nameOf(d, n.who))}</b> ${esc(n.line)}</span>`).join("");
  const faces = shown.map((n, i) => `<span class="lv-f${i === 0 ? " on" : ""}" style="--i:${i};--n:${shown.length}" data-i="${i}">${face(n.who, 28, n.state, nameOf(d, n.who))}</span>`).join("");
  const sp = spentLine(d, ui);
  return `<button class="g-tile" data-ga="goal" aria-label="Open the goal: ${esc(s.sentence)}">
    <span class="gt-sent">${esc(s.sentence)}</span>
    <span class="gt-body"${shown.length > 1 ? ` data-n="${shown.length}"` : ""}>
      ${s.count ? `<span class="gt-num"><span class="gt-n"><b>${esc(s.count.num)}</b><span>${esc(s.count.of)}</span></span>${came(s)}</span>` : s.n > 0 ? `<span class="gt-num"><span class="gt-n"><b>${s.got}</b><span>of ${s.n}</span></span>${marks(s.n, s.got)}</span>` : ""}
      <span class="gt-team"><span class="gt-faces">${faces}</span><span class="gt-live" data-live>${lines}</span></span>
    </span>
    <span class="gt-foot"><span class="gt-pace">${esc(pace(s))}</span><span class="gt-meta">${[sp, s.reportAt ? `Report at ${s.reportAt}` : ""].filter(Boolean).map(esc).join("  ·  ")}</span></span>
  </button>`;
}

/* ---------- the goal pane ---------- */
function fold(ui: Ui, key: string, label: string, val: string, body: string, cls = ""): string {
  const on = !!ui.open[key];
  return `<div class="g-fold${on ? " on" : ""}"><button class="g-frow" ${act("fold", key)} aria-expanded="${on}"><span class="gf-i">${I.chev}</span><span class="gf-l">${esc(label)}</span><span class="gf-v">${esc(val)}</span></button>${on ? `<div class="gf-b${cls}">${body}</div>` : ""}</div>`;
}

function notesBlock(d: Data, ui: Ui, k: WhoId): string {
  if (!ui.open[`notes:${k}`]) return "";
  const ns = (d.notes[k] ?? [])
    .map((n, i) => `<li class="${n.stale ? "old" : ""}">${n.stale ? `<em>${esc(n.stale)}</em>` : ""}<p>${esc(n.text)}</p>${n.said ? `<span class="dim">Sent to ${esc(nameOf(d, k))}</span>` : `<button class="g-say" data-ga="say" data-k="${esc(k)}" data-i="${i}">Say something to ${esc(nameOf(d, k))} about this</button>`}</li>`)
    .join("");
  return `<div class="g-notes"><div class="dim">Written by ${esc(nameOf(d, k))} for this goal. You can read them, not edit them.</div><ul>${ns}</ul></div>`;
}
const notesLink = (d: Data, ui: Ui, k: WhoId): string => !d.notes[k]?.length ? "" : `<button class="g-nl${ui.open[`notes:${k}`] ? " on" : ""}" ${act("fold", `notes:${k}`)} aria-expanded="${!!ui.open[`notes:${k}`]}">${esc(nameOf(d, k))}’s notes</button>`;

/** The overview: sentences written by code from the objectives, the pieces, the log and the money. */
function stateOfPlay(d: Data, ui: Ui): string {
  const s = d.snap;
  const sp = spentNow(d, ui);
  // a goal its budget paused says so under its name, with the button; it is not said twice
  const needs = [...(isCapped(d, ui) && !s.pause?.budget ? [`${esc(`Budget reached: ${spentLine(d, ui)}. Raise it or stop.`)}${s.pause?.may === false ? "" : ` ${raiseBtn}`}`] : []), ...s.needs.map(esc)];
  const run = s.now.filter((n) => n.state === "working" && n.step).map((n) => `${nameOf(d, n.who)} is ${lo(n.line)}, step ${n.step![0]} of ${n.step![1]}.`);
  const spentRow: string[] = [];
  if (sp > 0) {
    const on = !!ui.open.spent;
    const parts = !ui.capped && s.spend.byTool.length + s.spend.byDay.length + s.spend.byThread.length > 0;
    const sum = `<b>${esc(spentLine(d, ui))}</b>`;
    const total = parts ? `<button class="g-spent" ${act("fold", "spent")} aria-expanded="${on}">${sum}</button>` : sum;
    const part = (title: string, rows: [string, number][]): string => (rows.length ? `<span class="g-spt">${esc(title)}</span>${rows.map(([a, b]) => `<span><em>${esc(a)}</em><i>${esc(money(b))}</i></span>`).join("")}` : "");
    spentRow.push(`${total}${on && parts ? `<span class="g-spl">${part("By tool", s.spend.byTool)}${part("By day", s.spend.byDay)}${part("By thread", s.spend.byThread)}${s.spend.estimated ? '<span class="dim">Some figures are estimates until billed.</span>' : ""}</span>` : ""}`);
  }
  const rows: [string, string[], boolean][] = [
    ["Progress", s.objectives.map((o) => ((s.n > 0 || s.count) && o.after !== undefined ? esc(o.after) : `<b>${esc(o.bold)}</b>${esc(o.rest)}`)).filter(Boolean), true],
    ["Running", run.length ? [run.join(" ")] : [], false],
    ["Waiting", s.waiting, false],
    ["Needs you", needs, true],
    ["Spent", spentRow, true],
  ];
  const lad = `<ul class="g-lad">${s.ladder.map((r) => `<li><b>${esc(r.rung)}</b><span>${esc(r.example)}. ${esc(r.why)}</span></li>`).join("")}</ul>`;
  const auto = s.automated ? `<div class="g-folds one">${fold(ui, "ladder", `${s.automated.now}% of this project’s work is now automated`, `up from ${s.automated.before}% last week`, lad)}</div>` : "";
  return `<div class="g-sop"><div class="g-sopt">${esc(s.asOf)}</div><dl>${rows
    .filter(([, ps]) => ps.length)
    .map(([l, ps, html]) => `<div class="sp-r"><dt>${l}</dt><dd>${ps.map((t) => `<p>${html ? t : esc(t)}</p>`).join("")}</dd></div>`)
    .join("")}</dl>${auto}</div>`;
}

function overview(d: Data, ui: Ui): string {
  const s = d.snap;
  const top = Math.log10((s.funnel[0]?.n ?? 0) + 1) || 1;
  const funnel = s.funnel.length
    ? `<div class="g-funnel">${s.funnel.map((f) => `<button class="gn" ${act("app", f.tab)} aria-label="${esc(f.label)} ${f.n}"><b>${f.n.toLocaleString("en-US")}</b><span>${esc(f.label)}</span><i><u style="width:${Math.max(6, Math.round((Math.log10(f.n + 1) / top) * 100))}%"></u></i></button>`).join("")}</div>`
    : "";
  const now = s.now
    .map((n, i) => {
      const pct = n.step ? Math.round((n.step[0] / n.step[1]) * 100) : 0;
      return `<div class="g-now" data-agent="${esc(n.who)}"><button class="gn-main" ${n.chat || n.left ? act("thread", String(i)) : act("agent", n.who)}>${face(n.who, 30, n.state, nameOf(d, n.who))}<span class="gn-t"><span class="gn-h"><b>${esc(n.thread)}</b>${n.need ? '<span class="gn-dot"></span>' : ""}${n.left ? `<span class="gn-o" role="img" aria-label="Left open" title="Left open"></span>` : `<span class="gn-s">${n.step ? `${n.step[0]} of ${n.step[1]}` : ""}</span>`}</span><span class="gn-l">${esc(nameOf(d, n.who))}${n.left ? "" : `: ${esc(lo(n.line))}`}</span>${n.step ? `<span class="gn-bar"><i style="width:${pct}%"></i></span>` : ""}</span></button><div class="gn-x">${notesLink(d, ui, n.who)}</div>${notesBlock(d, ui, n.who)}</div>`;
    })
    .join("");
  const learned = `<ul class="g-lines">${s.learned.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`;
  const exact = `<ul class="g-lines">${s.exact.map(([a, b]) => `<li><button class="g-lk" data-ga="open" data-kind="tool" data-k="automations"><b>${esc(a)}</b><span>${esc(b)}</span></button></li>`).join("")}</ul>`;
  const rep = s.report ? `<div class="g-rep">${face(s.report.by, 24, "idle", nameOf(d, s.report.by))}<p>${esc(s.report.text)}</p></div>` : "";
  const folds = [
    s.learned.length ? fold(ui, "learned", "What it learned", String(s.learned.length), learned) : "",
    s.exact.length ? fold(ui, "exact", "Now exact", `${s.exact.length} automations`, exact) : "",
    s.report ? fold(ui, "report", "Latest report", s.report.when, rep) : "",
  ].join("");
  const count = !s.counted ? "" : ui.budEdit === "number" ? `<input class="bud" data-bud="number" value="${s.got || ""}" inputmode="decimal" aria-label="The number so far">` : `<button class="g-tx" ${act("edbud", "number")}>Set the number</button>`;
  // a goal that is over is one picture of how far it got, with its count under it; one that runs leads with the number
  const c = s.count;
  const counted = c ? `<b>${esc(c.num)}</b> ${esc(c.label)}` : `<b>${s.got}</b> of ${s.n} ${esc(s.unit)}`;
  const drawn = c ? came(s) : s.n > 0 ? marks(s.n, s.got) : "";
  const big = c ? `<b>${esc(c.num)}</b><span>${esc(c.label)}</span>` : `<b>${s.got}</b><span>of ${s.n} ${esc(s.unit)}</span>`;
  const over = s.ended && (s.n > 0 || c) ? `<div class="g-big over">${drawn}<div class="gb-p"><span>${counted}${s.pace ? `. ${esc(s.pace)}` : ""}</span><span class="dim">${esc(days(s))}</span></div></div>` : "";
  return `<div class="g-ov">
    ${stateOfPlay(d, ui)}
    ${over || `<div class="g-big">${s.n > 0 || c || count ? `<div class="gb-n">${s.n > 0 || c ? big : ""}${count}</div>${drawn}` : ""}<div class="gb-p"><span>${esc(s.pace)}</span><span class="dim">${esc(days(s))}</span></div></div>`}
    ${funnel}
    ${yoursHtml(d)}
    ${now ? `<div class="g-h">Threads</div><div class="g-nows">${now}</div>` : ""}
    ${folds ? `<div class="g-folds">${folds}</div>` : ""}
  </div>`;
}

function limitsHtml(d: Data, ui: Ui): string {
  return `<ul class="g-lim">${d.snap.limits
    .map((t, i) => (ui.edit === i ? `<li class="ed"><input data-lim="${i}" value="${esc(t)}" aria-label="Rule ${i + 1}"></li>` : `<li><button data-ga="editlim" data-k="${i}" aria-label="Edit rule ${i + 1}"><span>${esc(t)}</span><em>${I.edit}</em></button></li>`))
    .join("")}</ul>`;
}

const openCount = (p: Piece): number => p.criteria.filter((c) => !c.met).length;

/** The line under a piece's title: where it stands, in words. */
function pieceStatus(d: Data, p: Piece): string {
  if (p.owner !== d.snap.owner) return p.status;
  if (/^Yours/.test(p.status)) return p.status;
  if (p.state === "rests") return `Yours: ${lo(p.status)}`;
  if (p.state === "needs") return `Yours: ${openCount(p)} criteria open`;
  return `Yours: ${p.stand}`;
}

/** One piece of work: owner, status in words, its criteria, assign to me or assign back. */
function pieceHtml(d: Data, ui: Ui, p: Piece): string {
  const key = `check:${p.id}`;
  const on = !!ui.open[key];
  const mineNow = p.owner === d.snap.owner;
  const setBy = p.by === d.snap.owner ? "you" : nameOf(d, p.by);
  const pts = p.criteria.map((c) => `<li class="${c.met ? "met" : ""}">${c.met ? I.check : '<span class="pt-o"></span>'}<span class="pt-t">${esc(c.text)}</span><span class="pt-h">${esc(c.how)}</span></li>`).join("");
  const line =
    p.state === "done"
      ? `Set by ${esc(setBy)} before the work started. Checked once, when ${esc(nameOf(d, p.agent))} said it was finished.`
      : `Set by ${esc(setBy)} before the work started. ${mineNow ? `Only ${esc(setBy)} can change it.` : `${esc(nameOf(d, p.owner))} cannot change it; only ${esc(setBy)} can.`}`;
  const action = mineNow ? `<button class="g-tx" data-ga="handback" data-k="${esc(p.id)}">Assign to ${esc(nameOf(d, p.back))}</button>` : p.state === "done" ? "" : `<button class="g-tx" data-ga="takeover" data-k="${esc(p.id)}">Assign to me</button>`;
  const where = ui.moved[p.id] ? `<p class="pc-w">${mineNow ? `Assigned to you. Where it stands: ${esc(p.stand)}.` : `Assigned to ${esc(nameOf(d, p.owner))}. ${p.owner === d.snap.lead ? `${esc(nameOf(d, p.owner))} reads what you changed first.` : "It carries on from your last step."}`}</p>` : "";
  const body = on ? `<div class="pc-b"><p class="pc-l">${line}</p><div class="pc-d">Done when</div><ul class="pc-p">${pts}</ul>${where}<div class="pc-a">${action}</div></div>` : "";
  return `<div class="g-pc${on ? " on" : ""}"><button class="pc-h" ${act("fold", key)} aria-expanded="${on}">${whoFace(d, p.owner, 24)}<span class="pc-t"><b>${esc(p.title)}</b><span>${esc(pieceStatus(d, p))}</span></span><span class="gf-i">${I.chev}</span></button>${body}</div>`;
}

function budgetHtml(d: Data, ui: Ui): string {
  const s = d.snap;
  const sp = spentNow(d, ui);
  const edit = ui.budEdit === "money" ? `<input class="bud" data-bud="money" value="${s.budget ?? ""}" inputmode="decimal" aria-label="Budget in dollars">` : s.budget === null ? `<button class="bud-v" data-ga="edbud" data-k="money">Set a budget<em>${I.edit}</em></button>` : `<button class="bud-v" data-ga="edbud" data-k="money" aria-label="Change the budget">${esc(money(s.budget))}<em>${I.edit}</em></button>`;
  return `<ul class="g-bud"><li><span>${s.budget !== null ? "Money" : "Budget"}</span><b>${sp > 0 && s.budget !== null ? `${esc(money(sp))} of ` : ""}${edit}</b></li></ul>`;
}

function pfold(ui: Ui, k: string, label: string, val: string, body: string): string {
  const on = !!ui.open[`p:${k}`];
  return `<div class="g-fold${on ? " on" : ""}"><button class="g-frow" ${act("fold", `p:${k}`)} aria-expanded="${on}"><span class="gf-i">${I.chev}</span><span class="gf-l">${esc(label)}</span><span class="gf-v">${esc(val)}</span></button>${on ? `<div class="gf-b wide">${body}</div>` : ""}</div>`;
}

/** What the goal does without asking, and what it asks first. */
const heldHtml = (d: Data): string => {
  const list = (head: string, icon: string, rows: string[]): string => (rows.length ? `<ul class="g-held"><li class="dim">${head}</li>${rows.map((t) => `<li>${icon}<span>${esc(t)}</span></li>`).join("")}</ul>` : "");
  const also = stillAsks(d.snap.drafted ? d.snap.held : d.snap.allowed);
  return list("Allowed without asking", I.check, d.snap.allowed) + list(d.snap.drafted ? "Allowed once it starts" : "Asks first", I.lock, d.snap.held) + (also ? `<ul class="g-held"><li class="dim">${esc(also)}</li></ul>` : "");
};
const heldLine = (s: GoalSnap): string => (s.drafted ? "" : s.allowed.length ? `${s.allowed.length} without asking` : "Asks first");

const many = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
/** "Mira leads", "Mira leads, with Sage", "Mira leads, with Sage, Otto and Rook". */
const teamLine = (lead: string, rest: string[]): string => `${lead} leads${rest.length ? `, with ${rest.length > 1 ? `${rest.slice(0, -1).join(", ")} and ` : ""}${rest.at(-1)}` : ""}`;

function planTab(d: Data, ui: Ui): string {
  const s = d.snap;
  const team = s.team.map((r) => `<div class="g-trow">${face(r.id, 28, "idle", r.name)}<span class="tr-t"><button class="tr-n" ${act("agent", r.id)}><b>${esc(r.name)}</b></button><span>${esc(r.what)}</span>${r.lane ? `<span class="tr-lane">${esc(r.name)} ${esc(r.lane)}</span>` : ""}${notesLink(d, ui, r.id)}${notesBlock(d, ui, r.id)}</span>${r.model ? `<span class="tr-m">${esc(r.model)}<br><span class="dim">${esc(r.account)}</span></span>` : ""}</div>`).join("");
  const access = s.access.map((r) => `<button class="g-arow" data-ga="open" data-kind="learn" data-k="${esc(r.id)}"><b>${esc(r.name)}</b><span class="ar-h">${esc(r.how)}</span><span class="ar-w">${esc(r.what)}</span></button>`).join("");
  const runs = s.runs.map(([n, w], i) => `<button class="g-rrow" data-ga="open" data-kind="settings" data-k="ai"><i>${i + 1}</i><b>${esc(n)}</b><span class="dim">${esc(w)}</span></button>`).join("");
  const lead = whoName(s.lead, s.names[s.lead]);
  const folds = [
    s.team.length ? pfold(ui, "team", "Team", teamLine(lead, s.team.filter((r) => r.id !== s.lead).map((r) => r.name)), team) : "",
    s.access.length ? pfold(ui, "access", "Access", many(s.access.length, "app"), access) : "",
    s.limits.length ? pfold(ui, "limits", "Limits", many(s.limits.length, "rule"), limitsHtml(d, ui)) : "",
    s.allowed.length || s.held.length ? pfold(ui, "approvals", "Approvals", heldLine(s), heldHtml(d)) : "",
    s.runs.length ? pfold(ui, "runs", "Runs on", s.runsLine, `${runs}<p class="g-note">${esc(s.runsNote)}</p>`) : "",
  ].join("");
  return `<div class="g-pl">
    ${s.drafted && s.plan && !d.pieces.length ? "" : `<section><div class="g-h">Work, and when each is done</div>${d.pieces.map((p) => pieceHtml(d, ui, p)).join("") || '<p class="g-note">No work is planned yet.</p>'}</section>`}
    <section><div class="g-h">Budget</div>${budgetHtml(d, ui)}</section>
    <div class="g-folds">${folds}</div>
  </div>`;
}

/** Decisions: open questions, decisions and facts, each with who wrote it and its evidence. */
function boardTab(d: Data, ui: Ui): string {
  const b = d.board;
  const clash = b.facts.filter((f) => f.clash);
  const facts = b.facts.filter((f) => !f.clash);
  const settle: BoardLine[] = [];
  const seen: Record<string, boolean> = {};
  const lead = nameOf(d, d.snap.lead);
  for (const f of clash) {
    if (seen[f.id]) continue;
    const g = b.facts.find((x) => x.id === f.clash);
    if (!g) continue;
    seen[f.id] = seen[g.id] = true;
    const q = (x: BoardLine): string => x.text.replace(/\.$/, "");
    settle.push({ id: `x-${f.id}`, by: d.snap.lead, at: "two facts disagree", text: `${nameOf(d, f.by)} wrote “${q(f)}” and ${nameOf(d, g.by)} wrote “${q(g)}”. Which is right?`, ev: "ledger", evId: f.evId, evidence: "Two facts disagree, so neither is kept as a fact. The lead settles it.", clash: g.id });
  }
  const lineHtml = (r: BoardLine): string => {
    const key = `b:${r.id}`;
    const on = !!ui.open[key];
    const sub = r.id.startsWith("x-") ? `For ${lead} to settle, ${r.at}` : `${nameOf(d, r.by)}, ${r.at}`;
    return `<div class="g-bl${on ? " on" : ""}"><button class="bl-h" ${act("fold", key)} aria-expanded="${on}">${whoFace(d, r.by, 24)}<span class="bl-t"><span>${esc(r.text)}</span><i>${esc(sub)}</i></span><span class="gf-i">${I.chev}</span></button>${on ? `<div class="bl-b"><p>${esc(r.evidence)}</p>${r.ev ? `<button class="g-tx" data-ga="open" data-kind="${esc(r.ev)}" data-k="${esc(r.evId)}">Open the ${r.ev === "file" ? "file" : "record"}</button>` : ""}</div>` : ""}</div>`;
  };
  const sec = (h: string, rows: BoardLine[]): string => `<section><div class="g-h">${h}</div>${rows.map(lineHtml).join("")}</section>`;
  return `<div class="g-bd">${sec("Open questions", [...settle, ...b.questions])}${sec("Decisions", b.decisions)}${sec("Facts", facts)}
    <form class="g-add" data-add><input data-addf value="${esc(ui.line ?? "")}" placeholder="Add a question, a decision or a fact" aria-label="Add a question, a decision or a fact"><button type="submit" class="g-tx">Add</button></form>
    <p class="g-note">A line ending in a question mark is a question. A line starting with “Decided” is a decision.</p></div>`;
}

function activityTab(d: Data, ui: Ui): string {
  if (ui.history === "failed" && !d.act) return `<p class="g-note g-empty" role="status">The history could not be read. <button class="g-tx" data-ga="again">Try again</button></p>`;
  if (!d.act) return `<div aria-busy="true"></div>`;
  const { act: a, people } = d;
  return activityPage(a, { me: d.me, now: d.now ?? 0, nameOf: (k) => whoName(k, people[k] ?? a.names[k] ?? (k === d.snap.owner ? undefined : d.snap.names[k])) }, ui.open, a.more ? (ui.history === "busy" ? "busy" : "ready") : "");
}

/** The head of every tab: the goal's name, who leads it and when it ends; its finish line in full on a press; and how far it got, where the page under it does not already draw that. */
function headHtml(d: Data, ui: Ui): string {
  const s = d.snap;
  const title = s.title || s.sentence;
  const lead = nameOf(d, s.lead);
  const you = s.lead === s.owner;
  const ends = s.ended ? s.ended.replace(/^Deadline missed/, "Missed") : s.drafted ? s.started : `Ends on ${s.endsOn}`;
  const full = !!ui.open.full;
  const crew = d.crew ? crewRow(d.crew, d.me) : "";
  const more = title === s.sentence ? "" : `<button class="g-tx" ${act("fold", "full")} aria-expanded="${full}">Full goal</button>`;
  const pause = s.pause?.may && s.pause.live ? `<button class="g-tx" data-ga="pause">Pause</button>` : "";
  const far = s.count ? `${came(s)}<span><b>${esc(s.count.num)}</b> ${esc(s.count.of)}</span>` : s.n > 0 ? `${marks(s.n, s.got)}<span><b>${s.got}</b> of ${s.n}</span>` : "";
  const got = ui.tab !== "overview" && far ? `<div class="g-got${s.ended ? " over" : ""}">${far}</div>` : "";
  return `<h1>${esc(title)}</h1><p class="g-by">${whoFace(d, s.lead, 20)}<span>${esc(lead)} ${s.ended ? "led" : you ? "lead" : "leads"}. ${esc(ends)}.${more ? ` ${more}` : ""}</span>${pause}</p>${more && full ? `<p class="g-full">${esc(s.sentence)}</p>` : ""}${crew}${got}`;
}

function pausedHtml(d: Data): string {
  const p = d.snap.pause;
  if (!p?.paused) return "";
  const carry = p.may && !p.budget ? ` <button class="g-tx" data-ga="resume">Carry on</button>` : "";
  const { spent, budget } = d.snap;
  const over = p.budget && budget !== null && spent > budget ? ` ${money(spent)} of ${money(budget)} is spent: an answer that is already running is always finished.` : "";
  return `<p class="g-paused" role="status">${esc(pauseLine(p, (id) => nameOf(d, id), "", d.now ?? 0) + over)}${carry}${p.raise ? ` ${raiseBtn}` : ""}</p>`;
}

export function goalPane(d: Data, ui: Ui): string {
  const s = d.snap;
  const t = ui.tab;
  const tab = (k: Tab, l: string): string => `<button class="${t === k ? "on" : ""}" ${act("tab", k)} role="tab" aria-selected="${t === k}">${l}</button>`;
  const body = t === "plan" ? planTab(d, ui) : t === "board" ? boardTab(d, ui) : t === "activity" ? `<div class="g-act">${activityTab(d, ui)}</div>` : overview(d, ui);
  return `<div class="g-pane"><header class="g-hd">${headHtml(d, ui)}${draftHtml(d)}${stuckHtml(d)}${pausedHtml(d)}${ui.notice ? `<p role="status">${esc(ui.notice)}</p>` : ""}</header>
    ${d.crew && ui.crew ? crewSheet(d.crew, d.me, ui.adding, ui.crewFailed, d.snap.ended ? undefined : { id: d.snap.lead, name: nameOf(d, d.snap.lead) }) : ""}
    <nav class="g-tabs" role="tablist">${tab("overview", "Overview")}${tab("plan", "Plan")}${tab("board", "Decisions")}${tab("activity", "Activity")}</nav>${body}</div>`;
}

/* ---------- the plan before Go ---------- */
function planBody(d: Data, ui: Ui, k: string): string {
  const dr = d.snap.draft;
  if (k === "team") return `<ul class="g-lines plain pt">${dr.team.map(([a, w]) => `<li class="pf-a">${face(a, 24, "idle", nameOf(d, a))}<span><b>${esc(nameOf(d, a))}</b> ${esc(w)}</span></li>`).join("")}</ul>`;
  if (k === "access") return `<ul class="g-lines plain pt">${dr.access.map(([a, w]) => `<li><b>${esc(a)}</b><span>${esc(w)}</span></li>`).join("")}</ul>`;
  if (k === "budget") {
    const e = dr.estimate;
    return `${e ? `<ul class="g-lines plain pt"><li><span>Estimate</span><b>${esc(e.total)}</b></li>${e.parts.map(([a, b]) => `<li><span>${esc(a)}</span><b>${esc(b)}</b></li>`).join("")}<li><span>AI usage</span><b class="q">${esc(e.free)}</b></li></ul>` : ""}${d.snap.budget !== null ? `<p class="g-note">Anything over ${esc(money(d.snap.budget))} is held for you.</p>` : ""}`;
  }
  if (k === "limits") return limitsHtml(d, ui);
  if (k === "approvals") return heldHtml(d);
  return `<p class="g-note flush">${esc(dr.rehearsal)}</p>`;
}

export function planView(d: Data, ui: Ui): string {
  const s = d.snap;
  const dr = s.draft;
  if (ui.started) return `<div class="g-pv"><div class="g-started"><div class="gs-f">${face(s.lead, 44, "working", nameOf(d, s.lead))}</div><div class="gs-t"><b>Started.</b> ${esc(nameOf(d, s.lead))} leads.${s.reportAt ? ` First report at ${esc(s.reportAt)}.` : ""}</div><button class="g-btn q" data-ga="goal">Open the goal</button></div></div>`;
  const sizeOf = (v: string): string => Math.max(1.4, v.length * 0.56 + 0.3).toFixed(2);
  const sn = ui.n ?? dr.sentence.n;
  const sd = ui.date ?? dr.sentence.date;
  const pf: [string, string, string][] = [
    ["team", "Team", dr.teamLine],
    ["access", "Access", dr.accessLine],
    ...(s.budget !== null || dr.estimate ? ([["budget", "Budget", dr.budgetLine]] as [string, string, string][]) : []),
    ...(s.limits.length ? ([["limits", "Limits", many(s.limits.length, "rule")]] as [string, string, string][]) : []),
    ...(s.allowed.length || s.held.length ? ([["approvals", "Approvals", heldLine(s)]] as [string, string, string][]) : []),
    ["rehearsal", "Rehearsal", dr.rehearsalLine],
  ];
  const rows = pf
    .map(([k, l, v]) => {
      const on = !!ui.planOpen[k];
      return `<div class="g-fold${on ? " on" : ""}"><button class="g-frow" ${act("pfold", k)} aria-expanded="${on}"><span class="gf-i">${I.chev}</span><span class="gf-l">${esc(l)}</span><span class="gf-v">${esc(v)}</span></button>${on ? `<div class="gf-b">${planBody(d, ui, k)}</div>` : ""}</div>`;
    })
    .join("");
  return `<div class="g-pv"><div class="g-eyebrow">Your goal, as Vyre understood it</div>
    <h1 class="g-sent">${dr.sentence.mid === "" ? esc(dr.sentence.pre) : `${esc(dr.sentence.pre)} <input class="wd" data-w="n" value="${esc(sn)}" style="width:${sizeOf(sn)}em" aria-label="Number"> ${esc(dr.sentence.mid)} <input class="wd" data-w="date" value="${esc(sd)}" style="width:${sizeOf(sd)}em" aria-label="Date">`}</h1>
    <div class="g-folds">${rows}</div>
    <div class="g-go"><button class="g-btn pri" data-ga="go">Go</button></div></div>`;
}
