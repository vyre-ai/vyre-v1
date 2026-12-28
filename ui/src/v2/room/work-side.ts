// The work of a chat has one home at a time: rows under the last message, or the side view. This file says which rows there are and draws both places.
// When the log's read of the work (engine.work.view) is here, every row and every number comes from it, so a reload shows the same picture. The live turns only say what is being written this moment.
import { COLOURS, recipe } from "../faces/shapes.ts";
import { atWork, helperLook, leftRunning } from "./at-work.ts";
import { moveButton, workBody, type WorkRun } from "./dock.ts";
import { AWAY_WORD, doneLine, hasWorking, rowsOfTruth } from "./work-truth.ts";
import { liveLine, rowsView, saying, type RowLook, type WorkRow } from "./rows.ts";
import { instrumentPage, instrumentTiles } from "./instruments.ts";
import { face, firstName, iconButton, type RoomState } from "./view.ts";
import { h, type VNode } from "./vnode.ts";
import { planOf, stepWords, type PlanView } from "./work-plan.ts";

const thread = (s: RoomState): string => s.view?.thread.id ?? "";

export const sideOpen = (s: RoomState): boolean => !!s.view && !!s.sides?.has(thread(s));

/** Opens or closes the side for the chat on screen, and remembers it on this device. */
export function setSide(s: RoomState, open: boolean): void {
  if (!s.view || !s.sides) return;
  if (open) s.sides.set(thread(s), "side");
  else s.sides.delete(thread(s));
}

export function unfoldRow(s: RoomState, id: string): void {
  const at = thread(s) + "|" + id;
  if (!s.rowsOpen?.delete(at)) s.rowsOpen?.add(at);
}

const rowOf = (r: WorkRun): WorkRow => ({
  id: r.id,
  kind: "agent",
  agentId: r.by,
  name: r.name,
  title: r.name,
  doing: r.now,
  colour: r.colour,
  state: r.state === "needs" ? "needs_you" : r.state,
  ...(r.began ? { startedAt: r.began } : {}),
  ...(r.thread ? { stopIn: r.thread } : {}),
});

const commands = (s: RoomState): WorkRow[] =>
  leftRunning(s).map((c) => ({ id: c.id, kind: "command", agentId: "", name: c.name, title: c.what ?? "A command", doing: "Running in the background", state: "working", startedAt: c.began }));

const helpers = (s: RoomState): WorkRow[] =>
  (s.crew?.members ?? []).map((m) => {
    // another person's helper comes as "Helper 1", which says nothing about the job
    const doing = m.step ?? (/^Helper( \d+)?$/.test(m.title) ? "" : m.title);
    return {
      id: m.id,
      kind: m.mate ? "teammate" : "helper",
      agentId: m.agent,
      name: m.mate ? m.title : "Helper",
      title: m.title,
      ...(doing ? { doing } : {}),
      state: m.state,
      ...(m.chat ? { threadId: m.id } : {}),
    };
  });

/** A helper's own face. It is not one of the company's agents, so it is named for what it is. */
const helperFace = (r: WorkRow): VNode => h("span", { cls: "face", draw: { kind: "face", id: helperLook(r.id, r.agentId), size: 28, name: "Helper" }, attrs: { title: "Helper" } });

/** The helper's own chat, only when the log says it has one this person may open. */
const chatOf = (s: RoomState): ((id: string) => string | undefined) => {
  const withChat = new Set((s.crew?.members ?? []).flatMap((m) => (m.chat ? [m.id] : [])));
  return (id) => (withChat.has(id) ? id : undefined);
};

const colourOf = (agent: string): string | undefined => (agent ? COLOURS[recipe(agent).colour]?.body : undefined);

/** An agent that has begun a new reply is at work, also while the log still calls its last one done: its line is the live one until the log has it. */
function withBegun(rows: WorkRow[], runs: WorkRun[]): WorkRow[] {
  const over = (r: WorkRow): boolean => r.kind === "agent" && r.state === "done";
  const begun = runs.filter((run) => !run.thread && !rows.some((r) => r.kind === "agent" && r.agentId === run.by && !over(r)));
  if (!begun.length) return rows;
  return [...begun.map(rowOf), ...rows.filter((r) => !(over(r) && begun.some((run) => run.by === r.agentId)))];
}

function parts(s: RoomState): { runs: WorkRun[]; rows: WorkRow[]; look: RowLook } {
  const away = !!s.workAway;
  // nothing is shown as running while the server can not be reached
  const runs = away ? [] : atWork(s);
  const at = thread(s) + "|";
  const run = new Map(runs.map((r) => [r.id, r]));
  // a row from the log names an agent by its agent, or a helper by the chat of its own: the live turn is the same worker
  const runFor = (r: WorkRow): WorkRun | undefined => {
    const exact = run.get(r.id);
    if (exact) return exact;
    if (r.kind === "agent") return runs.find((x) => x.by === r.agentId && (!x.thread || x.thread === r.threadId));
    if (r.kind === "helper" || r.kind === "teammate") return runs.find((x) => x.thread !== undefined && (x.thread === r.id || x.thread === r.threadId));
    return undefined;
  };
  const stops = new Set(away ? [] : leftRunning(s).flatMap((c) => (c.mayStop ? [c.id] : [])));
  const look: RowLook = {
    open: new Set([...(s.rowsOpen ?? [])].filter((k) => k.startsWith(at)).map((k) => k.slice(at.length))),
    now: s.now ?? 0,
    mayStop: !s.guest && !away,
    away,
    beside: (r) => {
      const found = runFor(r);
      if (found) return moveButton(found);
      return stops.has(r.id) ? h("button", { cls: "wk-stop", act: "bg-stop", data: { id: r.id }, attrs: { type: "button", "aria-label": `Stop what ${r.name} left running` } }, "Stop") : null;
    },
    face: (r) => runFor(r)?.face ?? (r.kind === "helper" ? helperFace(r) : face(s, r.agentId, 28, r.state === "needs_you" ? "needs" : "thinking")),
    body: (r) => {
      const found = runFor(r);
      // the job a helper was given, when the row shows the step it is on instead
      if (r.kind === "helper" && r.doing !== r.title) return h("p", { cls: "wr-task" }, r.title);
      // one bare step that the row already says is not said again
      const step = found?.flow.length === 1 ? found.flow[0] : undefined;
      return !found || (step?.k === "step" && !step.more && step.label === r.doing) ? null : workBody(found);
    },
  };
  // the log is the one source when it has answered; the live turns and the crew are only a stand-in while it has not
  const rows = s.work ? withBegun(rowsOfTruth(s.work, chatOf(s), colourOf), runs) : [...runs.map(rowOf), ...helpers(s), ...commands(s)];
  return { runs, rows, look };
}

/** The one who leads is the first agent at work, or the agent the log names as leading. */
function leading(s: RoomState, runs: WorkRun[], rows: WorkRow[]): WorkRow | null {
  const first = s.work ? (s.work.rows.find((r) => r.kind === "agent" && r.state === "working")?.id ?? runs[0]?.id) : runs[0]?.id;
  return (first !== undefined ? rows.find((r) => r.id === first) : undefined) ?? null;
}

const awayNote = (s: RoomState, rows: WorkRow[], always = false): VNode | null => (s.workAway && (always || rows.length > 0) ? h("p", { cls: "wr-away", attrs: { role: "alert" } }, AWAY_WORD) : null);

/** The last sentence of the work: "All done." only when the log says so, otherwise what is still open. */
const endLine = (s: RoomState): VNode | null => {
  const line = doneLine(s.work, !!s.workAway);
  // an agent that has just begun is at work before the log has said so
  if (!line || !s.work || hasWorking(s.work) || atWork(s).length > 0) return null;
  return h("p", { cls: "wr-done" + (s.work.done ? " ok" : " open"), attrs: { role: "status" } }, line);
};

/** Under the last message: the line of the agent that leads and, while the side is shut, everyone else as rows. */
export function underChat(s: RoomState): VNode | null {
  const { runs, rows, look } = parts(s);
  const lead = leading(s, runs, rows);
  const shut = !sideOpen(s);
  const rest = rows.filter((r) => r !== lead);
  const list = shut ? rowsView(rest, look) : null;
  const away = awayNote(s, rows);
  const end = endLine(s);
  if (!lead && !list && !end && !away) return null;
  return h("div", { cls: "wr", data: { key: "wr" } }, away, lead ? liveLine(lead, look) : null, end, list);
}

const going = (rows: WorkRow[]): boolean => rows.some((r) => r.state === "working" || r.state === "waiting" || r.state === "needs_you");

/** "Step 1 of 4, find the cause". A word written in capitals keeps them. */
const stepOf = (p: PlanView): string => {
  const text = p.steps[p.at - 1]?.text ?? "";
  const said = /^[A-Z][a-z ]/.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text;
  return `Step ${p.at} of ${p.total}` + (said ? ", " + said : "");
};

/** How much of the step it is on stands filled, in the bars (beside.css) and the ring. */
const PART = 0.45;

/** How far the plan is, as a ring around the side's button, while somebody is at it. */
export function sideRing(s: RoomState, button: VNode): VNode {
  const plan = planOf(s.work);
  if (!s.view || !plan || !going(parts(s).rows)) return button;
  const circle = (cls: string, more: Record<string, string> = {}): VNode => h("circle", { svg: true, cls, attrs: { cx: "18", cy: "18", r: "16", fill: "none", pathLength: "100", ...more } });
  const ring = h("svg", { svg: true, cls: "wr-ring", attrs: { viewBox: "0 0 36 36", "aria-hidden": "true" } }, circle("wr-ring-of"), circle("wr-ring-done", { "stroke-dasharray": `${Math.round(((plan.done + (plan.steps[plan.at - 1]?.state === "open" ? PART : 0)) / plan.total) * 100)} 100` }));
  return h("span", { cls: "wr-ringed", data: { key: "wr-ringed" } }, button, ring);
}

const bars = (p: PlanView): VNode =>
  h(
    "div",
    { cls: "wr-bars", data: { key: "wr-bars" }, attrs: { role: "img", "aria-label": `${p.done} of ${p.total} steps done` } },
    // the step it is on stands part filled, as long as it is not done itself
    p.steps.map((step, i) => h("i", { cls: "wr-bar " + step.state + (i === p.at - 1 && step.state === "open" ? " now" : "") })),
  );

const planPage = (p: PlanView, rows: WorkRow[]): VNode => {
  const words = stepWords(p, (id) => rows.find((r) => r.kind === "agent" && r.agentId === id)?.state);
  return h(
    "div",
    { cls: "in-page", data: { key: "in-page:plan" } },
    h("header", { cls: "in-head" }, h("button", { cls: "in-back", act: "instrument-back", attrs: { type: "button", "aria-label": "Back" } }, "\u2039"), h("h2", null, "Plan")),
    h("ol", { cls: "wr-steps" }, p.steps.map((step, i) => h("li", { cls: step.state }, h("span", null, step.text), h("small", null, words[i]!)))),
  );
};

export function sidePanel(s: RoomState): VNode | null {
  if (!sideOpen(s)) return null;
  const { runs, rows, look } = parts(s);
  // the one who leads is the heading; everyone else stands under it
  // the one who leads is the heading; everyone else stands under it
  const lead = leading(s, runs, rows);
  const list = rowsView(rows.filter((r) => r !== lead), look);
  // the side always says when the server can not be reached, even with no row to show
  const away = awayNote(s, rows, true);
  const end = endLine(s);
  const read = s.work;
  const plan = planOf(read);
  const title = lead ? (s.workAway ? lead.name + ": not known" : saying(lead)) : !s.workAway && going(rows) ? "Still working" : "Work in this chat";
  const front = lead?.agentId ?? read?.top?.agentId ?? s.view?.thread.lead ?? "";
  const page = s.workPage === "plan" ? plan && planPage(plan, rows) : s.workPage ? instrumentPage(s.workPage, read?.numbers, (id) => firstName(s, id), s.now ?? 0, front) : null;
  const empty = !away && !end && !list && !lead && !read ? h("p", { cls: "wr-none" }, "Nothing is running in this chat.") : null;
  return h(
    "aside",
    { cls: "wk-panel wr-side", data: { key: "wr-side:" + thread(s) }, attrs: { "aria-label": "Work in this chat" } },
    h(
      "header",
      { cls: "wk-head" + (lead ? " wr-head" : "") },
      lead ? face(s, lead.agentId, 40, lead.state === "needs_you" ? "needs" : "thinking") : null,
      h("div", { cls: "wr-heading" }, lead ? h("h2", { cls: "wr-title" }, title) : h("b", null, title), plan ? h("small", null, stepOf(plan)) : null),
      h("span", { cls: "wk-gap" }),
      plan && !page ? h("button", { cls: "wr-act", act: "work-plan", attrs: { type: "button" } }, "Plan") : null,
      iconButton("work-close", "Close", "close"),
    ),
    h("div", { cls: "wk-body" }, page ?? [away, end, plan ? bars(plan) : null, list ?? empty, instrumentTiles(read?.numbers, front)]),
  );
}
