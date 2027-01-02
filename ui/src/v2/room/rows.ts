// The work of a chat as rows: agents, helpers, teammates and background commands. The same rows stand under the last message
// or at the side, never in both. Plain data in, a tree out. A thing that is not known is left out, never guessed.
import { h, type VNode } from "./vnode.ts";
import { money } from "../money.ts";
import { lasted, ticked, writingDots } from "./work.ts";

export type RowState = "working" | "waiting" | "needs_you" | "done" | "failed" | "stopped";

export interface WaitsFor {
  kind: "signin" | "answer" | "approval";
  site?: string;
}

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
  /** ms it worked on the answer it is on, the time it waited for a person left out */
  worked?: number;
  /** what it wrote for that answer, in tokens */
  tokens?: number;
  /** everything that answer used: what was read, how much of it came from the cache, and the price once it is known */
  use?: { read: number; cached?: number; costMicros?: number };
  /** what it waits for, when it needs a person */
  waitsFor?: WaitsFor;
  /** the chat of its own, when it has one */
  threadId?: string;
  /** an agent asked in to help, which keeps its own name and face */
  mate?: boolean;
  /** the replies it works in, when that is not the open chat: Stop goes there */
  stopIn?: string;
}

export interface RowLook {
  /** the words of the one who leads are coming in right above, under its face */
  writing?: boolean;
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

/** What it waits for, in words that go after "is". */
export function waiting(w: WaitsFor | undefined): string {
  if (w?.kind === "signin") return "Waiting for you to sign in" + (w.site ? " to " + w.site : "");
  if (w?.kind === "answer") return "Waiting for your answer";
  return "Waiting for you";
}

/** "840", "1.2k", "34k", "3.4M". */
export function short(n: number): string {
  if (n < 1000) return String(n);
  const [part, unit] = n < 999_500 ? [n / 1000, "k"] : [n / 1_000_000, "M"];
  return (part < 9.95 ? part.toFixed(1).replace(/\.0$/, "") : String(Math.round(part))) + unit;
}

const secs = (from: number, to: number): number => Math.max(0, Math.round((to - from) / 1000));

function what(r: WorkRow, away = false): string {
  if (away && going(r)) return "Not known";
  if (r.state === "needs_you") return r.waitsFor ? waiting(r.waitsFor) : "Needs you";
  if (r.state === "failed") return "Failed";
  if (r.state === "stopped") return "Stopped";
  if (r.state === "done" && r.worked !== undefined) return "Worked for " + lasted(secs(0, r.worked));
  if (r.state === "done") return r.startedAt !== undefined && r.endedAt !== undefined ? "Worked for " + lasted(secs(r.startedAt, r.endedAt)) : "Finished";
  return r.doing || (r.state === "waiting" ? "Waiting" : "Working");
}

/** How far it is when that is known, else how long it has been at it. */
function when(r: WorkRow, now: number, away = false): VNode | null {
  if (r.state !== "working" || away) return null;
  if (r.count) return h("span", { cls: "wr-when" }, `${r.count.done} of ${r.count.total}`);
  if (r.startedAt === undefined) return null;
  return h("span", { cls: "wr-when wk-time", data: { began: String(r.startedAt), short: "1" } }, ticked(secs(r.startedAt, now)));
}

const TERMINAL = ["M5 8l4 4-4 4", "M12 17h7"];

const sign = (): VNode =>
  h("svg", { svg: true, cls: "i", attrs: { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" } }, TERMINAL.map((d) => h("path", { svg: true, attrs: { d } })));

const chevron = (): VNode => h("svg", { svg: true, cls: "i wr-go", attrs: { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" } }, h("path", { svg: true, attrs: { d: "M9 6l6 6-6 6" } }));

const button = (act: string, label: string, data: Record<string, string>, said = label): VNode => h("button", { cls: "wr-act", act, data, attrs: { type: "button", "aria-label": said } }, label);

/** Everything the answer used, for who wants to know. */
function useOf(r: WorkRow): VNode | null {
  if (!r.use) return null;
  const { read, cached, costMicros } = r.use;
  const parts = [`${short(r.tokens ?? 0)} tokens written`, `${short(read)} read` + (cached ? `, ${short(cached)} of it from the cache` : ""), costMicros ? money(Math.round(costMicros / 10_000) / 100) : ""];
  return h("p", { cls: "wr-task wr-use" }, parts.filter(Boolean).join(" \u00b7 "));
}

/** What stands under an unfolded row. A command has nothing to unfold. */
function inside(r: WorkRow, look: RowLook): VNode {
  const acts = [
    r.threadId ? button("thread", "Open its chat", { id: r.threadId }) : null,
    look.mayStop && going(r) && r.threadId && (r.kind === "helper" || r.kind === "teammate") ? button("work-stop", "Stop", { id: r.id, thread: r.threadId }, "Stop " + r.name) : null,
    look.mayStop && going(r) && r.kind === "agent" ? button("work-stop", "Stop", { id: r.id, agent: r.agentId, ...(r.stopIn ? { thread: r.stopIn } : {}) }, "Stop " + r.name) : null,
  ].filter((a) => a !== null);
  return h("div", { cls: "wr-in" }, look.body(r), look.away ? null : useOf(r), acts.length ? h("div", { cls: "wr-acts" }, acts) : null);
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

/** Three strokes that breathe in turn, beside words that shine: something is being done this moment. */
/** What the one who leads is doing, as a sentence. */
export const saying = (lead: WorkRow): string => isDoing(lead.name, lead.state === "needs_you" ? waiting(lead.waitsFor) : (lead.doing ?? ""));

/** The one line under the last message: what the agent really does, and for how long. */
const FACES = 5;

/** Who it was: a command by what it was for, a helper by its job, an agent by name. "" when all there is to go by is its kind. */
const whoIs = (r: WorkRow): string => {
  const name = (r.kind === "command" ? r.title : r.name).trim();
  return name === "Helper" || name === "A command" ? "" : name;
};

/** "Nova", "Nova and Read the offers", "Nova, Read the offers and 2 more". */
function names(rows: readonly WorkRow[]): string {
  const all = rows.map(whoIs);
  if (all.length < 3) return all.join(" and ");
  return all.length === 3 ? `${all[0]}, ${all[1]} and ${all[2]}` : `${all[0]}, ${all[1]} and ${all.length - 2} more`;
}

/** Everyone whose work is over, as one line: their small faces and who they are. */
export function finishedLine(done: readonly WorkRow[], face: (r: WorkRow) => VNode, act: string, data: Record<string, string>, open?: boolean): VNode {
  // a helper that failed or was stopped did not finish: it is named under its own word only
  const said: [WorkRow[], string][] = [
    [done.filter((r) => r.state !== "failed" && r.state !== "stopped"), "finished"],
    [done.filter((r) => r.state === "failed"), "failed"],
    [done.filter((r) => r.state === "stopped"), "stopped"],
  ];
  const named = done.every((r) => whoIs(r) !== "");
  // where one has no name of its own they are counted, and said for what they are
  const kind = done.every((r) => r.kind === "helper") ? ["helper", "helpers"] : done.every((r) => r.kind === "command") ? ["command", "commands"] : ["job", "jobs"];
  const line = said
    .filter(([rows]) => rows.length > 0)
    .map(([rows, word], i) => (named ? `${names(rows)} ${word}` : `${rows.length}${i ? "" : " " + kind[rows.length === 1 ? 0 : 1]} ${word}`))
    .join(", ");
  return h(
    "button",
    { cls: "wr-fin", act, data, attrs: { type: "button", ...(open === undefined ? {} : { "aria-expanded": String(open) }) } },
    h("span", { cls: "wr-faces", attrs: { "aria-hidden": "true" } }, done.filter((r) => r.kind !== "command").slice(0, FACES).map((r) => face(r))),
    h("span", { cls: "wr-who" }, line),
  );
}

export function liveLine(lead: WorkRow, look: RowLook): VNode {
  const open = look.open.has(lead.id);
  // while the server can not be reached nothing ticks: how long it has been at it is not known
  const working = lead.state === "working" && !look.away;
  // waiting for an answer, the line says only that: no clock and no count. Waiting for a sign-in it keeps both, standing still
  const waits = lead.state === "needs_you" && lead.waitsFor?.kind !== "signin";
  const time = look.away || waits
    ? null
    : lead.state === "needs_you"
      ? lead.worked === undefined ? null : h("span", null, ticked(secs(0, lead.worked)))
      : lead.startedAt === undefined ? null : h("span", { cls: "wk-time", data: { began: String(lead.startedAt), short: "1" } }, ticked(secs(lead.startedAt, look.now)));
  const wrote = !look.away && !waits && lead.tokens ? `${short(lead.tokens)} tokens` : "";
  const said = look.away && going(lead) ? lead.name + ": not known" : saying(lead);
  const face = look.writing ? null : h("span", { cls: "wr-face", attrs: { "aria-hidden": "true" } }, look.face(lead));
  const press = { type: "button", "aria-expanded": String(open), };
  const row = h(
    "button",
    { cls: "wr-row", act: "row-unfold", data: { id: lead.id }, attrs: press },
    face,
    // only who and what are announced; the counting stands outside
    h("span", { cls: "wr-said", attrs: { role: "status" } }, working && said.startsWith(lead.name) ? [h("b", null, lead.name), said.slice(lead.name.length)] : said, working ? writingDots() : null),
    h("span", { cls: "wr-count" }, time, time && wrote ? ", " : null, wrote || null),
  );
  return h("div", { cls: "wr-line " + lead.state + (look.writing ? " under" : ""), data: { key: "wr-line", fly: lead.id }, ...(lead.colour ? { vars: { "--walk": lead.colour } } : {}) }, h("div", { cls: "wr-top" }, row, look.beside?.(lead) ?? null), open ? inside(lead, look) : null);
}
