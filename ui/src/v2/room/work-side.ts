// The work of a chat has one home at a time: rows under the last message, or the side view. This file says which rows there are and draws both places.
// When the log's read of the work (engine.work.view) is here, every row and every number comes from it, so a reload shows the same picture. The live turns only say what is being written this moment.
import { COLOURS, recipe } from "../faces/shapes.ts";
import { atWork, helperLook, leftRunning } from "./at-work.ts";
import { moveButton, workBody, type WorkRun } from "./dock.ts";
import { AWAY_WORD, doneLine, missingSentence, hasWorking, rowsOfTruth } from "./work-truth.ts";
import { finishedLine, liveLine, rowsView, saying, type RowLook, type WorkRow } from "./rows.ts";
import { instrumentPage, instrumentTiles } from "./instruments.ts";
import { face, firstName, iconButton, type RoomState } from "./view.ts";
import { shownHere } from "./offer.ts";
import { rowsOf } from "./turns.ts";
import { h, type VNode } from "./vnode.ts";
import { planOf, stepWords, type PlanView } from "./work-plan.ts";

const thread = (s: RoomState): string => s.view?.thread.id ?? "";

/** Whether the side is drawn now. With another window beside the chat it is not, and it is still remembered as open. */
export const sideOpen = (s: RoomState): boolean => !!s.view && (s.hosted ? s.hosted.shown : !s.crowded && !!s.sides?.has(thread(s)));

/** Opens or closes the side for the chat on screen, and remembers it on this device. */
export function setSide(s: RoomState, open: boolean): void {
  if (s.hosted) return s.hosted.ask(open);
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
    const unnamed = /^Helper( \d+)?$/.test(m.title);
    return {
      id: m.id,
      kind: m.mate ? "teammate" : "helper",
      agentId: m.agent,
      name: m.mate || !unnamed ? m.title : "Helper",
      title: m.title,
      ...(m.step ? { doing: m.step } : {}),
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

/** An agent whose call is stopped at a card nobody has answered is not running it: it waits for you. The log still says "working", since the call has not come back. */
function heldAtCard(s: RoomState, rows: WorkRow[], runFor: (r: WorkRow) => WorkRun | undefined): { rows: WorkRow[]; held: Set<string> } {
  const asked = new Map<string, number>();
  for (const m of s.view?.messages ?? []) if (m.k === "ask" && !m.answered) asked.set(m.by, Math.max(asked.get(m.by) ?? 0, m.ts ?? 0));
  const held = new Set<string>();
  const out = rows.map((r): WorkRow => {
    if (r.kind !== "agent" || r.state !== "working") return r;
    const at = asked.get(r.agentId);
    const run = at === undefined ? undefined : runFor(r);
    // what is stopped at the card is a step already begun. A reply with no step yet, or with one begun after the card went up, is not waiting at it
    const steps = run?.flow.flatMap((f) => (f.k === "step" ? [f.at ?? 0] : [])) ?? [];
    if (at === undefined || !steps.length || steps.some((begun) => begun > at)) return r;
    held.add(r.id);
    const { doing: _doing, startedAt: _began, worked: _worked, tokens: _tokens, use: _use, waitsFor: _waits, ...bare } = r;
    return { ...bare, state: "needs_you" };
  });
  return { rows: out, held };
}

function parts(s: RoomState): { runs: WorkRun[]; rows: WorkRow[]; look: RowLook; held: Set<string> } {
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
      if (r.kind === "helper" && r.name !== r.title && r.doing !== r.title) return h("p", { cls: "wr-task" }, r.title);
      // one bare step that the row already says is not said again
      const step = found?.flow.length === 1 ? found.flow[0] : undefined;
      return !found || (step?.k === "step" && !step.more && step.label === r.doing) ? null : workBody(found);
    },
  };
  // the log is the one source when it has answered; the live turns and the crew are only a stand-in while it has not
  const rows = s.work ? withBegun(rowsOfTruth(s.work, chatOf(s), colourOf), runs) : [...runs.map(rowOf), ...helpers(s), ...commands(s)];
  const held = heldAtCard(s, rows, runFor);
  return { runs, rows: held.rows, look, held: held.held };
}

/** The one who leads is the first agent at work, else the first that waits for a person. */
function leading(s: RoomState, runs: WorkRun[], rows: WorkRow[]): WorkRow | null {
  const inLog = (state: WorkRow["state"]): string | undefined => s.work?.rows.find((r) => r.kind === "agent" && r.state === state)?.id;
  const begun = runs.find((run) => rows.some((r) => r.id === run.id))?.id;
  const first = inLog("working") ?? begun ?? inLog("needs_you") ?? runs[0]?.id;
  return (first !== undefined ? rows.find((r) => r.id === first) : undefined) ?? null;
}

const awayNote = (s: RoomState, rows: WorkRow[], always = false): VNode | null => (s.workAway && (always || rows.length > 0) ? h("p", { cls: "wr-away", attrs: { role: "alert" } }, AWAY_WORD) : null);

/** The last word of the work in the chat: "All done" with what was done, once the log says so. What is still open is not said here, it stands in the side. */
const endLine = (s: RoomState): VNode | null => {
  const line = s.work?.done ? doneLine(s.work, !!s.workAway) : null;
  // an agent that has just begun is at work before the log has said so
  if (!line || !s.work || hasWorking(s.work) || atWork(s).length > 0) return null;
  return h("p", { cls: "wr-done ok", attrs: { role: "status" } }, line);
};

/** What is still missing, for the side: one heading, then each thing in whole words. A step is said as it is. */
const stillOpen = (s: RoomState): VNode | null => {
  const missing = s.work && !s.work.done && !s.workAway ? s.work.missing.filter((m) => m.kind !== "working") : [];
  const items = [...new Set(missing.map((m) => (m.kind === "step" && m.text ? m.text : missingSentence([m]))))];
  if (!items.length) return null;
  const line = (t: string): VNode => h("li", { cls: "wr-miss" }, t.charAt(0).toUpperCase() + t.slice(1));
  return h("section", { cls: "wr-missing" }, h("h3", { cls: "wr-todo" }, "Still to do"), h("ul", {}, items.map(line)));
};

/** The agents whose question stands in the chat as a card, waiting for an answer. */
const asking = (s: RoomState): Set<string> => new Set((s.view?.messages ?? []).flatMap((m) => (m.k === "ask" && !m.answered ? [m.by] : [])));

const isGoing = (r: WorkRow): boolean => r.state === "working" || r.state === "waiting" || r.state === "needs_you";

/** The key of the side's fold, among the rows that stand unfolded. */
const FINISHED = "finished";

/** The leader's line counts this answer only, not every answer before it. Its Stop is the one in the box, unless it works in replies elsewhere. */
function leadLine(s: RoomState, lead: WorkRow, runs: WorkRun[], look: RowLook): VNode {
  const began = runs.find((r) => r.id === lead.id || r.by === lead.agentId)?.began;
  // the log counts the time worked; only a reply that began after the log was read counts from its own start
  const known = lead.worked !== undefined && (began === undefined || lead.state !== "working" || began <= (s.work?.at ?? 0));
  const { worked: _worked, tokens: _tokens, use: _use, ...bare } = lead;
  const line = known || began === undefined || lead.state === "needs_you" ? lead : { ...bare, startedAt: began };
  // with two agents at work the box ends both, so the first keeps a Stop of its own
  const boxStops = runs.length <= 1 && !!(s.view?.live ?? s.live) && (!lead.stopIn || lead.stopIn === thread(s));
  const writing = rowsOf(s.view?.live ?? s.live).some((r) => r.by === lead.agentId && !!r.words);
  const own = lead.agentId;
  return liveLine(line, { ...look, ...(own ? { face: (r: WorkRow) => (r.id === lead.id ? face(s, own, 32, r.state === "needs_you" ? "needs" : "thinking") : look.face(r)) } : {}), writing, ...(boxStops ? { mayStop: false } : {}) });
}

/** Under the last message: the line of the agent that leads and, while the side is shut, a row for each one still at work and one line for the finished. */
export function underChat(s: RoomState): VNode | null {
  const { runs, rows, look, held } = parts(s);
  const found = leading(s, runs, rows);
  // a card that asks says it all: no row above it says the same. A sign-in takes a while, so its line stays and says what it waits for
  const asked = asking(s);
  const quiet = (r: WorkRow): boolean => r.kind === "agent" && r.state === "needs_you" && r.waitsFor?.kind !== "signin" && asked.has(r.agentId) && !held.has(r.id);
  const lead = found && !quiet(found) ? found : null;
  const rest = sideOpen(s) ? [] : rows.filter((r) => r !== found && !quiet(r));
  const list = rowsView(rest.filter(isGoing), look);
  // an agent whose reply stands right above did not "finish" anything, unless it ticked off steps of a plan
  const done = rest.filter((r) => !isGoing(r) && !(r.kind === "agent" && r.state === "done" && !r.count?.done));
  const fold = done.length ? finishedLine(done, look.face, "work-side", {}) : null;
  const away = awayNote(s, rows);
  const end = endLine(s);
  if (!lead && !list && !fold && !end && !away) return null;
  const long = !s.crowded && !sideOpen(s) && runs.length > 1 && runs.some((r) => (s.now ?? 0) - (r.began ?? s.now ?? 0) > 60_000);
  return h("div", { cls: "wr", data: { key: "wr" } }, away, lead ? leadLine(s, lead, runs, look) : null, end, list, fold, long ? h("button", { cls: "offer-watch", act: "work-side", attrs: { type: "button" } }, "Watch beside") : null);
}

const going = (rows: WorkRow[]): boolean => rows.some(isGoing);

/** "Step 1 of 4, find the cause". A word written in capitals keeps them. */
const stepOf = (p: PlanView): string => {
  const text = p.steps[p.at - 1]?.text ?? "";
  const said = /^[A-Z][a-z ]/.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text;
  return `Step ${p.at} of ${p.total}` + (said ? ", " + said : "");
};

/** How much of the step it is on stands filled, in the bars (beside.css) and the ring. */
const PART = 0.45;

/** The word a waiting tab has, on the side's button, while that tab is out of sight. */
export const sideNew = (s: RoomState, button: VNode): VNode =>
  s.hosted?.fresh ? h("span", { cls: "wr-newed", data: { key: "wr-newed" } }, button, h("em", { cls: "wr-new", attrs: { "aria-hidden": "true" } }, "new")) : button;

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
  const big = shownHere(s);
  if (big)
    return h(
      "aside",
      { cls: "wk-panel wr-side", data: { key: "wr-side:" + thread(s) }, attrs: { "aria-label": big.title || "Beside this chat" } },
      h("header", { cls: "wk-head" }, h("div", { cls: "wr-heading" }, h("b", null, big.title)), h("span", { cls: "wk-gap" }), iconButton("work-close", "Close", "close")),
      h("div", { cls: "wr-shown", data: { key: "shown:" + big.id, shown: big.id } }),
    );
  const { runs, rows, look } = parts(s);
  // the one who leads is the heading; everyone else stands under it
  const lead = leading(s, runs, rows);
  const rest = rows.filter((r) => r !== lead);
  // a failure or a stop that "Still to do" names is not counted again under it
  const told = (r: WorkRow): boolean => !!s.work && !s.work.done && !s.workAway && s.work.missing.some((m) => (m.kind === "failed" || m.kind === "stopped") && (m.rowId ? m.rowId === r.id : !!m.agentId && m.agentId === r.agentId));
  const done = rest.filter((r) => !isGoing(r) && !told(r));
  const unfolded = look.open.has(FINISHED);
  const list =
    rest.length > 0
      ? h("div", { cls: "wr-rows" }, rowsView(rest.filter(isGoing), look), done.length ? finishedLine(done, look.face, "row-unfold", { id: FINISHED }, unfolded) : null, unfolded ? rowsView(done, look) : null)
      : null;
  // the side always says when the server can not be reached, even with no row to show
  const away = awayNote(s, rows, true);
  const end = endLine(s);
  const open = stillOpen(s);
  const read = s.work;
  const plan = planOf(read);
  const title = lead ? (s.workAway ? lead.name + ": not known" : saying(lead)) : !s.workAway && going(rows) ? "Still working" : "Work in this chat";
  const front = lead?.agentId ?? read?.top?.agentId ?? s.view?.thread.lead ?? "";
  const page = s.workPage === "plan" ? plan && planPage(plan, rows) : s.workPage ? instrumentPage(s.workPage, read?.numbers, (id) => firstName(s, id), s.now ?? 0, front, s.context ?? {}) : null;
  const body = [away, end, open, plan ? bars(plan) : null, list, instrumentTiles(read?.numbers, front)];
  // nothing at all to draw, whether the read has answered or not: it says so and is never a blank side
  const empty = !lead && !body.some(Boolean) ? h("p", { cls: "wr-none" }, "Nothing is running in this chat.") : null;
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
    h("div", { cls: "wk-body" }, page ?? empty ?? body),
  );
}
