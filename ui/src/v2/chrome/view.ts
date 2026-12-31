// The side panel, the Overview and the capsule as markup, in the prototype's own classes (vcx-*). Every value from data goes through esc().
import { whoName } from "../../../../lib/who.ts";
import { esc } from "../esc.ts";
import { face } from "../goal/faces.ts";
import type { AgentsAccess, Capsule, GoalSnap, Held, Side, Thread } from "./queries.ts";

export type Page = "chat" | "overview";
export type SpendBy = "tool" | "day" | "thread";

export interface Ui {
  page: Page;
  thOpen: boolean;
  thQ: string;
  thDone: boolean;
  spentOpen: boolean;
  spendBy: SpendBy;
  draft: string;
  /** what the last answer to a card came back with, in words (a card that changed: "It changed. Look again.") */
  notice: string;
}
export interface Data {
  side: Side;
  threads: Thread[];
  snap: GoalSnap | null;
  capsule: Capsule | null;
  agents: AgentsAccess | null;
}
export const newUi = (): Ui => ({ page: "chat", thOpen: false, thQ: "", thDone: false, spentOpen: false, spendBy: "tool", draft: "", notice: "" });

const ICO: Record<string, string> = {
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4.2l2.8 1.8"/>', min: '<path d="M9.5 5v4.5H5M14.5 19v-4.5H19M5 5l5 5M19 19l-5-5"/>', close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', chev: '<path d="M10 7l5 5-5 5"/>', down: '<path d="M7 10l5 5 5-5"/>', back: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
  mic: '<rect x="9" y="4" width="6" height="10" rx="3"/><path d="M6 11a6 6 0 0 0 12 0M12 17v3"/>', up: '<path d="M12 18V6M7 11l5-5 5 5"/>',
};
const ico = (k: string): string => `<svg class="vcx-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICO[k] ?? ""}</svg>`;
const ib = (a: string, k: string, tip: string, on = false): string => `<button class="vcx-ib${on ? " vcx-on" : ""}" data-a="${a}" title="${esc(tip)}" aria-label="${esc(tip)}">${ico(k)}</button>`;
const word = (a: string, text: string, extra = ""): string => `<button class="vcx-w" data-a="${a}"${extra}>${esc(text)}</button>`;
const money = (n: number): string => `$${Math.round(n).toLocaleString("en-US")}`;
const nm = (d: Side, k: string): string => whoName(k, d.names[k]);

function msg(d: Side, m: Side["messages"][number]): string {
  if (m.line) return `<div class="vcx-ref">${esc(m.text)}</div>`;
  const who = m.by === "you" ? "<b>You</b>" : `${face(m.by, 20, "idle", nm(d, m.by))}<b>${esc(nm(d, m.by))}</b>`;
  return `<div class="vcx-m"><div class="vcx-mh2">${who}<span class="vcx-t">${esc(m.at)}</span></div><p>${esc(m.text)}</p></div>`;
}

/** The held card: what waits for a person, the rule that held it, and the two answers. Only a real cost is named (L59). */
export function heldCard(h: Held): string {
  // the answers wait for the ids: the agent has not asked to send until the card has its task and its hold
  const allow = h.taskId && h.digest ? `<button class="vcx-pri" data-a="approve" data-id="${esc(h.id)}">Allow</button>` : "";
  const deny = h.taskId && h.holdId ? word("hold", "Deny", ` data-id="${esc(h.id)}"`) : "";
  const answers = allow || deny ? `<div class="vcx-bt">${allow}${deny}</div>` : "";
  return `<div class="vcx-m vcx-held" data-held="${esc(h.id)}"><div class="vcx-need">Needs you</div><p>${esc(h.title)}${h.cost ? ` ${esc(h.cost)}.` : ""}</p><p class="vcx-grey">${esc(h.rule)}</p>${(h.requests ?? []).slice(0, 4).map((r) => `<p class="vcx-grey">${esc(r)}</p>`).join("")}${answers}</div>`;
}

function threadRow(d: Data, ui: Ui, t: Thread): string {
  const cur = t.id === d.side.thread.id;
  return `<li class="vcx-tr2${cur ? " vcx-cur2" : ""}" data-a="thread" data-id="${esc(t.id)}" role="button" tabindex="0"><div class="vcx-trl"><b>${esc(t.name)}</b><span class="vcx-grey">${esc(t.state)}</span>${t.status === "needs" && t.question ? `<span class="vcx-am vcx-tq">${esc(t.question)}</span>` : ""}</div><span class="vcx-trf">${t.faces.map((k) => face(k, 20, "idle", nm(d.side, k))).join("")}</span><span class="vcx-trw">${esc(t.moved)}</span></li>`;
}
function threadMenu(d: Data, ui: Ui): string {
  const q = ui.thQ.toLowerCase();
  const L = d.threads.filter((t) => !q || t.name.toLowerCase().includes(q));
  const need = L.filter((t) => t.status === "needs");
  const act = L.filter((t) => t.status === "active");
  const done = L.filter((t) => t.status === "done");
  return `<div data-closes='[data-a="threads"]' class="vcx-thm"><div class="vcx-thq"><input data-thq value="${esc(ui.thQ)}" placeholder="Find a thread" aria-label="Find a thread" autocomplete="off">${ib("newth", "plus", "Start a thread")}</div>
    <ul>${[...need, ...act].map((t) => threadRow(d, ui, t)).join("")}</ul>
    ${done.length ? `<button class="vcx-thd" data-a="thdone" aria-expanded="${ui.thDone}">Done ${done.length}<span class="vcx-chev${ui.thDone ? " vcx-up" : ""}">${ico("down")}</span></button>${ui.thDone ? `<ul>${done.map((t) => threadRow(d, ui, t)).join("")}</ul>` : ""}` : ""}
    <div class="vcx-spf vcx-thf"><span>${esc(d.side.space)}</span></div></div>`;
}

/** The Overview: the goal surface's own data in a narrow column. Spent opens a breakdown by tool, by day and by thread; nothing at zero. */
export function overview(d: Data, ui: Ui): string {
  const s = d.snap;
  if (!s) return "";
  const prog = s.objectives.map((o) => `<p class="vcx-ovp"><b>${esc(o.bold)}</b>${esc(o.rest)}</p>`).join("");
  const pct = s.n > 0 ? Math.min(100, Math.round((s.got / s.n) * 100)) : 0;
  const run = s.now.filter((n) => n.state === "working").map((n) => `<p>${esc(n.thread)}: ${esc(whoName(n.who, s.names[n.who]))} ${esc(n.line.charAt(0).toLowerCase() + n.line.slice(1))}.</p>`).join("");
  const wait = s.waiting.map((w) => `<div class="vcx-wl"><p>${esc(w)}</p></div>`).join("");
  const rows = ui.spendBy === "tool" ? s.spend.byTool : ui.spendBy === "day" ? s.spend.byDay : s.spend.byThread;
  const by = (k: SpendBy, l: string): string => `<button class="vcx-w${ui.spendBy === k ? " vcx-cur" : ""}" data-a="spby" data-id="${k}" aria-pressed="${ui.spendBy === k}">${l}</button>`;
  const spent = s.spent > 0 ? (s.budget !== null ? `${money(s.spent)} of ${money(s.budget)}` : money(s.spent)) : "";
  const need = s.needs.length ? `<div class="vcx-ovs vcx-row" data-a="backchat" role="button" tabindex="0"><div><div class="vcx-lab vcx-amb">Needs you</div>${s.needs.map((x) => `<p>${esc(x)}</p>`).join("")}</div><span class="vcx-chev">${ico("chev")}</span></div>` : "";
  return `<div class="vcx-ov2"><div class="vcx-ovs"><div class="vcx-lab">Progress</div>${prog}<div class="vcx-bar2"><i style="width:${pct}%"></i></div></div>
    ${run ? `<div class="vcx-ovs"><div class="vcx-lab">Running</div>${run}</div>` : ""}${wait ? `<div class="vcx-ovs"><div class="vcx-lab">Waiting</div>${wait}</div>` : ""}${need}
    ${spent ? `<button class="vcx-ovs vcx-row" data-a="spent" aria-expanded="${ui.spentOpen}"><div><div class="vcx-lab">Spent</div><p>${esc(spent)}</p></div><span class="vcx-chev vcx-dn${ui.spentOpen ? " vcx-up" : ""}">${ico("down")}</span></button>${ui.spentOpen ? `<div class="vcx-ovs vcx-brk"><div class="vcx-tabs2">${by("tool", "By tool")}${by("day", "By day")}${by("thread", "By thread")}</div>${rows.map(([a, b]) => `<div class="vcx-bl"><span>${esc(a)}</span><b>${esc(money(b))}</b></div>`).join("")}</div>` : ""}` : ""}</div>`;
}

/** "Let my agents use this Chrome": the person's own switch. On means only while this window is open: nothing is kept, a closed socket or a restart closes it. */
export function agentsRow(a: AgentsAccess | null): string {
  if (!a) return "";
  return `<div class="vcx-ovs vcx-ag"><div><div class="vcx-lab">Let my agents use this Chrome</div>${a.open ? '<p class="vcx-grey">Only while this window is open.</p>' : ""}</div><button class="vcx-sw2" role="switch" aria-checked="${a.open}" aria-label="Let my agents use this Chrome" data-a="agents"><i></i></button></div>`;
}

/** The side: head with the project word and the thread switcher, the conversation, the held card, the composer. */
export function sidePanel(d: Data, ui: Ui): string {
  const s = d.side;
  const ov = ui.page === "overview";
  const working = s.live !== null;
  const title = ov
    ? `<span class="vcx-sdn">Overview</span>`
    : `${word("overview", s.project.name)}<span class="vcx-sep">/</span><button class="vcx-thn" data-a="threads" aria-expanded="${ui.thOpen}" title="Threads">${esc(s.thread.name)}${ico("down")}</button>`;
  const right = ib("history", "clock", "History") + ib("smaller", "min", "Make smaller") + ib("close", "close", "Close");
  const body = ov ? overview(d, ui) + agentsRow(d.agents) : `${s.messages.map((m) => msg(s, m)).join("")}${s.live ? `<div class="vcx-ref">${esc(s.live)}</div>` : ""}${s.held.map(heldCard).join("")}${ui.notice ? `<p class="vcx-grey vcx-notice">${esc(ui.notice)}</p>` : ""}`;
  const comp = `<div class="vcx-sc"><div class="vcx-sf">${face(s.lead, 28, working ? "working" : "idle", nm(s, s.lead))}<input data-cin value="${esc(ui.draft)}" placeholder="Ask, @ someone, / skill" aria-label="Ask" autocomplete="off"><span class="vcx-sfi">${ib("mic", "mic", "Hold Option to talk")}</span><button class="vcx-go" data-a="go" aria-label="Ask">${ico("up")}</button></div>${working ? '<div class="vcx-sw"><span class="vcx-gap"></span><button class="vcx-stop" data-a="stop">Stop</button></div>' : ""}</div>`;
  return `<aside class="vcx-side"><div class="vcx-sdh"><div class="vcx-sdh1">${ov ? ib("back", "back", "Back") : ""}${title}<span class="vcx-gap"></span>${right}</div>${ui.thOpen && !ov ? threadMenu(d, ui) : ""}</div>
    <div class="vcx-cv" data-cv>${body}</div>${comp}</aside>`;
}

/** The capsule: one line on the page, the composer at the smallest size. */
export function capsule(d: Data, ui: Ui): string {
  const c = d.capsule;
  if (!c) return "";
  if (!c.project) return `<div class="vcx-cap vcx-glass"><span class="vcx-lb vcx-grey">Not in a project.</span><span class="vcx-hr"></span><span class="vcx-tx vcx-grey">Vyre sees nothing on this tab.</span></div>`;
  if (c.mode === "stopped") return `<div class="vcx-cap vcx-glass">${face(c.lead, 28, "idle", c.leadName)}<span class="vcx-lb">${esc(c.project.name)}. ${esc(c.line)}</span><span class="vcx-gap"></span><span class="vcx-rt vcx-hb">${word("resume", "Resume")}</span></div>`;
  if (c.mode === "working") return `<div class="vcx-cap vcx-glass">${face(c.lead, 28, "working", c.leadName)}<span class="vcx-lb">${esc(c.project.name)}. ${esc(c.line)}</span><span class="vcx-gap"></span><span class="vcx-rt vcx-hb"><button class="vcx-stop" data-a="stop">Stop</button></span></div>`;
  return `<div class="vcx-cap vcx-glass">${face(c.lead, 28, "idle", c.leadName)}<span class="vcx-lb">${word("project", c.project.name)}. ${esc(c.line)}</span><span class="vcx-hr"></span><input data-cin value="${esc(ui.draft)}" placeholder="Ask about this page, or say what to do here" aria-label="Ask" autocomplete="off">${ib("mic", "mic", "Hold Option to talk")}</div>`;
}
