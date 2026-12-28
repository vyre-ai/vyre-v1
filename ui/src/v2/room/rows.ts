// The work of a chat as rows: agents, helpers, teammates and background commands. The same rows stand under the last message
// or at the side, never in both. Plain data in, a tree out. A thing that is not known is left out, never guessed.
import { h, type VNode } from "./vnode.ts";
import { lasted, ticked } from "./work.ts";

export type RowState = "working" | "waiting" | "needs_you" | "done" | "failed" | "stopped";

export interface WorkRow {
  id: string;
  kind: "agent" | "helper" | "teammate" | "command";
  agentId: string;
  name: string;
  /** what it was asked to do, or what the command is for */
  title: string;
  doing?: string;
  state: RowState;
  startedAt?: number;
  endedAt?: number;
  count?: { done: number; total: number };
  /** the agent's own colour, for the line that says what it does */
  colour?: string;
  /** tokens so far */
  tokens?: number;
  /** the chat of its own, when it has one */
  threadId?: string;
  /** an agent asked in to help, which keeps its own name and face */
  mate?: boolean;
  /** the replies it works in, when that is not the open chat: Stop goes there */
  stopIn?: string;
}

export interface RowLook {
  /** the rows that stand unfolded */
  open: ReadonlySet<string>;
  now: number;
  mayStop: boolean;
  /** the server could not be reached: open rows are not known to be running and nothing ticks */
  away?: boolean;
  face(row: WorkRow): VNode;
  /** what an unfolded row shows above its buttons */
  body(row: WorkRow): VNode | null;
  /** a press that must not hide in the fold: Move to background, or Stop for a command left running */
  beside?(row: WorkRow): VNode | null;
}

const going = (r: WorkRow): boolean => r.state === "working" || r.state === "waiting" || r.state === "needs_you";

/** "Mira is reading every page". Words that do not start as going on are not bent into it. */
export function isDoing(name: string, doing: string): string {
  if (!doing) return name + " is thinking";
  return /^[A-Za-z][a-z]+ing\b/.test(doing) ? `${name} is ${doing[0]!.toLowerCase()}${doing.slice(1)}` : `${name}: ${doing}`;
}

const secs = (from: number, to: number): number => Math.max(0, Math.round((to - from) / 1000));

function what(r: WorkRow, away = false): string {
  if (away && going(r)) return "Not known";
  if (r.state === "needs_you") return "Needs you";
  if (r.state === "failed") return "Failed";
  if (r.state === "stopped") return "Stopped";
  if (r.state === "done") return r.startedAt !== undefined && r.endedAt !== undefined ? "Worked for " + lasted(secs(r.startedAt, r.endedAt)) : "Finished";
  return r.doing || (r.state === "waiting" ? "Waiting" : "Working");
}

/** How far it is when that is known, else how long it has been at it. */
function when(r: WorkRow, now: number, away = false): VNode | null {
  if (!going(r) || away) return null;
  if (r.count) return h("span", { cls: "wr-when" }, `${r.count.done} of ${r.count.total}`);
  if (r.startedAt === undefined) return null;
  return h("span", { cls: "wr-when wk-time", data: { began: String(r.startedAt), short: "1" } }, ticked(secs(r.startedAt, now)));
}

const TERMINAL = ["M5 8l4 4-4 4", "M12 17h7"];

const sign = (): VNode =>
  h("svg", { svg: true, cls: "i", attrs: { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" } }, TERMINAL.map((d) => h("path", { svg: true, attrs: { d } })));

const chevron = (): VNode => h("svg", { svg: true, cls: "i wr-go", attrs: { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" } }, h("path", { svg: true, attrs: { d: "M9 6l6 6-6 6" } }));

const button = (act: string, label: string, data: Record<string, string>, said = label): VNode => h("button", { cls: "wr-act", act, data, attrs: { type: "button", "aria-label": said } }, label);

/** What stands under an unfolded row. A command has nothing to unfold. */
function inside(r: WorkRow, look: RowLook): VNode {
  const acts = [
    r.threadId ? button("thread", "Open its chat", { id: r.threadId }) : null,
    look.mayStop && going(r) && r.threadId && (r.kind === "helper" || r.kind === "teammate") ? button("work-stop", "Stop", { id: r.id, thread: r.threadId }, "Stop " + r.name) : null,
    look.mayStop && going(r) && r.kind === "agent" ? button("work-stop", "Stop", { id: r.id, agent: r.agentId, ...(r.stopIn ? { thread: r.stopIn } : {}) }, "Stop " + r.name) : null,
  ].filter((a) => a !== null);
  return h("div", { cls: "wr-in" }, look.body(r), acts.length ? h("div", { cls: "wr-acts" }, acts) : null);
}

const item = (r: WorkRow, look: RowLook): VNode => {
  const command = r.kind === "command";
  const inner = [
    h("span", { cls: "wr-face" }, command ? sign() : look.face(r)),
    h("span", { cls: "wr-text" }, h("b", { cls: "wr-name" }, command ? r.title : r.name), h("span", { cls: "wr-what" }, what(r, look.away))),
    when(r, look.now, look.away),
  ];
  // a command left running has nothing to unfold, only its time and its Stop
  const open = !command && look.open.has(r.id);
  const row = command ? h("span", { cls: "wr-row" }, inner) : h("button", { cls: "wr-row", act: "row-unfold", data: { id: r.id }, attrs: { type: "button", "aria-expanded": String(open) } }, inner, chevron());
  return h("li", { cls: "wr-item " + r.state + (command ? " wk-left" : ""), data: { key: "wr:" + r.id, fly: r.id } }, h("div", { cls: "wr-top" }, row, look.beside?.(r) ?? null), open ? inside(r, look) : null);
};

export function rowsView(rows: WorkRow[], look: RowLook): VNode | null {
  return rows.length ? h("ul", { cls: "wr-list" }, rows.map((r) => item(r, look))) : null;
}

const tokens = (n: number): string => (n < 1000 ? `${n} tokens` : `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k tokens`);

/** Three strokes that breathe in turn, beside words that shine: something is being done this moment. */
const turning = (): VNode =>
  h("svg", { svg: true, cls: "wr-sign", attrs: { viewBox: "0 0 18 18", fill: "none", "aria-hidden": "true" } }, ["M9 2v14", "M3 5.5l12 7", "M15 5.5l-12 7"].map((d) => h("path", { svg: true, attrs: { d } })));

/** What the one who leads is doing, as a sentence. */
export const saying = (lead: WorkRow): string => isDoing(lead.name, lead.state === "needs_you" ? "Waiting for you" : (lead.doing ?? ""));

/** The one line under the last message: what the agent really does, for how long, and how much it has read and written. */
export function liveLine(lead: WorkRow, look: RowLook): VNode {
  const open = look.open.has(lead.id);
  // while the server can not be reached nothing ticks: how long it has been at it is not known
  const time = lead.startedAt === undefined || look.away ? null : h("span", { cls: "wk-time", data: { began: String(lead.startedAt), short: "1" } }, ticked(secs(lead.startedAt, look.now)));
  const working = lead.state === "working" && !look.away;
  const said = look.away && going(lead) ? lead.name + ": not known" : saying(lead);
  const row = h(
    "button",
    { cls: "wr-row", act: "row-unfold", data: { id: lead.id }, attrs: { type: "button", "aria-expanded": String(open) } },
    h("span", { cls: "wr-face", attrs: { "aria-hidden": "true" } }, look.face(lead)),
    // only who and what are announced; the counting stands outside
    working ? turning() : null,
    h("span", { cls: "wr-said", attrs: { role: "status" } }, working ? h("span", { cls: "wr-shine" }, said) : said),
    h("span", { cls: "wr-count" }, time, lead.tokens ? (time ? ", " : "") + tokens(lead.tokens) : null),
  );
  return h("div", { cls: "wr-line " + lead.state, data: { key: "wr-line", fly: lead.id }, ...(lead.colour ? { vars: { "--walk": lead.colour } } : {}) }, h("div", { cls: "wr-top" }, row, look.beside?.(lead) ?? null), open ? inside(lead, look) : null);
}
