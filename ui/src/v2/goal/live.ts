// The goal surface over the product's capabilities. What fits today: a goal's finish line and number (goals.get), its tasks as the Plan's pieces, who is asked (waiting), money spent, the activity.
// What does not exist yet is listed in GAPS.md, and each such field is left empty here (never the sample), so a real goal never shows invented words.
import type { Crew, CrewRow } from "./crew.ts";
import { offersGoal, OVER } from "./offer.ts";
import type { CapMap } from "../../../../generated/types.ts";
import { goalInput } from "./new-goal.ts";
import { assistantOf } from "../shell/assistant.ts";
import { allowsWords } from "../../../../lib/goal-allows.ts";
import { pauseOf } from "../pause.ts";
import { knowsName, learnNames, whoName } from "../../../../lib/who.ts";
import { partsIn, validZone } from "../../../../lib/zones.ts";
import { knowFaces } from "../faces/shapes.ts";
import type { LiveMap, LiveMaps } from "../provider/types.ts";
import { countOf, countsDown, mineOf, planOf, stuckOf } from "./facts.ts";
import type { Activity, ActivityRow, Board, BoardLine, Draft, GoalSnap, Now, Note, Objective, OfProject, Piece, PieceState, Spend, WhoId } from "./queries.ts";
import { mintUuid } from "../../../../lib/ids.ts";

type Who = { kind: string; id: string };
interface TaskLine { taskId: string; key?: string; title: string; state: string; assigned?: Who; blocked: boolean; left?: boolean; threadId?: string; criteria?: { text: string; how?: string; met: boolean }[]; setBy?: Who; was?: Who }
interface WaitLine { taskId: string; kind: string; title: string; assigned?: Who; since: number }
interface Finish { kind: string; line: string; target?: number; unit?: string; direction?: string; source?: { kind: string; label?: string } }
interface GoalRow {
  id: string; title: string; finish: Finish; deadline: number; owner: string; leadAgentId: string; helpers: Who[]; budget: { spendMicros?: number; turns?: number };
  rhythm: { every: string; at?: string }; zone: string; permissions: { act: string; target: string; label: string; granted?: boolean }[]; status: string; statusReason?: string;
  progress: { value?: number; target?: number; start?: number; error?: string; readAt?: number; items?: number; itemsDone?: number; tasks?: number; tasksDone?: number }; spentMicros: number; createdAt: number; endedAt?: number; projectId?: string; threadId?: string; pausedBy?: string; pausedAt?: number; mayControl?: boolean; mayCount?: boolean;
}
export interface GoalsGet { goal: GoalRow; draftPlan?: { key: string; title: string; assigned: Who; doneMeans?: string[] }[]; tasks: TaskLine[]; waiting: WaitLine[]; activity: ActivityRow[] }

const DAY = 86_400_000;
/** "Now" for a read, without reading the clock: the latest moment the goal itself shows (its number read, its newest activity). The answers say "as of" this moment. */
export const asOf = (g: GoalsGet): number => Math.max(g.goal.createdAt, g.goal.progress.readAt ?? 0, ...g.activity.map((a) => a.at));

// Times are read in the goal's zone through lib/zones.ts (the one place that does zone math).
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const zoneOf = (zone: string): string => (validZone(zone) ? zone : "UTC");
const pad = (n: number): string => String(n).padStart(2, "0");
export const dayMonth = (ms: number, zone: string): string => {
  const p = partsIn(ms, zoneOf(zone));
  return `${p.day} ${MONTHS[p.month - 1]}`;
};
const clock = (ms: number, zone: string): string => {
  const p = partsIn(ms, zoneOf(zone));
  return `${pad(p.hour)}:${pad(p.minute)}`;
};
const weekdayDate = (ms: number, zone: string): string => `${WEEKDAYS[partsIn(ms, zoneOf(zone)).dow]} ${dayMonth(ms, zone)}`;
const when = (ms: number, now: number, zone: string): string => {
  const days = Math.floor((now - ms) / DAY);
  return days <= 0 ? `Today ${clock(ms, zone)}` : days === 1 ? `Yesterday ${clock(ms, zone)}` : `${weekdayDate(ms, zone)} ${clock(ms, zone)}`;
};

/** "At this pace, 10 by about 22 January." from the number so far; says so plainly when there is nothing to go on. */
export function paceLine(got: number, n: number, createdAt: number, now: number, deadline: number, zone: string): string {
  if (n <= 0) return "";
  if (got >= n) return "The number is reached.";
  const used = Math.max(1, (now - createdAt) / DAY);
  if (got <= 0) return now > deadline ? "The deadline has passed." : "Nothing counted yet, so there is no pace.";
  const ends = createdAt + (n / got) * used * DAY;
  return `At this pace, ${n} by about ${dayMonth(ends, zone)}.`;
}

const short = (id: string): string => id.replace(/^[a-z]+_/, "").slice(0, 6);
export type Names = (ids: string[]) => Promise<Record<string, string>>;

/** How a goal ended, in a person's words; undefined while it is not over. */
const ENDED: Record<string, string | undefined> = { done: "Done", missed: "Deadline missed", stopped: "Stopped" };
/** A task that was not finished when its goal ended: nobody works on it for the goal any longer. */
const leftOpen = (g: GoalsGet, t: TaskLine): boolean => ENDED[g.goal.status] !== undefined && (t.left === true || (t.state !== "done" && t.state !== "canceled"));

const stateOf = (t: TaskLine): PieceState => (t.state === "done" ? "done" : t.state === "in_review" || t.state === "awaiting_approval" ? "needs" : t.blocked ? "rests" : "running");
const statusOf = (t: TaskLine, name: (k: string) => string): string => {
  if (t.state === "done") return "Done";
  if (t.state === "canceled") return "Withdrawn";
  if (t.state === "in_review") return "Waiting for a review";
  if (t.state === "awaiting_approval") return "Waiting for an OK";
  if (t.blocked) return "Waiting for another piece of work";
  return t.state === "doing" ? `${t.assigned ? name(t.assigned.id) : "Someone"} is working on it` : "Not started";
};

/** goals.get to the pieces of the Plan. A task keeps its criteria on the task, set by whoever set them (slice 2 of the goal lane). */
export function piecesOf(g: GoalsGet, name: (k: string) => string): Piece[] {
  return g.tasks
    .filter((t) => t.state !== "canceled" || leftOpen(g, t))
    .map((t) => {
      const owner = t.assigned?.id ?? g.goal.leadAgentId;
      const status = leftOpen(g, t) ? "Left open" : statusOf(t, name);
      const agent = t.was?.id ?? (t.assigned?.kind === "agent" ? t.assigned.id : g.goal.leadAgentId);
      return {
        id: t.taskId, title: t.title, agent, owner, back: agent, by: t.setBy?.id ?? g.goal.owner, state: leftOpen(g, t) ? "rests" : stateOf(t), status, stand: status.toLowerCase(),
        criteria: (t.criteria ?? []).map((c) => ({ text: c.text, how: c.how ?? "", met: c.met })),
      };
    });
}

interface BLine { id: string; kind: string; text: string; by: Who; at: number; evidence?: { kind: string; id: string; note: string }; clash?: string; ask?: boolean; waitingOn?: Who }
export interface BoardAnswer { questions: BLine[]; decisions: BLine[]; facts: BLine[]; zone: string }

/** goals.board.list to the board of the Decisions tab: the open questions (what agents asked first), the decisions and the facts. */
export function boardFrom(a: BoardAnswer, name: (k: string) => string): Board {
  const line = (l: BLine): BoardLine => ({
    id: l.id, by: l.by.id, at: `${weekdayDate(l.at, a.zone)} ${clock(l.at, a.zone)}`, text: l.text,
    ev: l.evidence?.kind === "file" ? "file" : l.evidence?.kind === "ledger" ? "ledger" : "", evId: l.evidence?.id ?? "",
    evidence: l.evidence?.note || (l.ask ? (l.waitingOn && name(l.waitingOn.id) !== "Someone" ? `Waiting on ${name(l.waitingOn.id)}.` : "Waiting on a person.") : "No record is attached."),
    ...(l.clash ? { clash: l.clash } : {}),
  });
  return { facts: a.facts.map(line), decisions: a.decisions.map(line), questions: a.questions.map(line) };
}

/** engine.spend.by_project: a project's real money, never zero rows. */
export interface SpendAnswer { totalMicros: number; byTool: { tool: string; micros: number }[]; byDay: { day: string; micros: number }[]; byThread: { threadId: string; name?: string; micros: number }[] }

/** The money of a goal as the card and the Spent sheet read it: one total, then by tool, by day and by thread, in dollars. Nothing at zero. */
export function spendOf(s: SpendAnswer, goalThread: string | undefined): Spend {
  const usd = (m: number): number => m / 1e6;
  const dayWords = (d: string): string => {
    const [y, mo, da] = d.split("-").map(Number);
    return y && mo && da ? weekdayDate(Date.UTC(y, mo - 1, da), "UTC") : d;
  };
  // the engine files a model's cost under "model:<provider>"; a person reads one line, AI
  const tools = new Map<string, number>();
  for (const r of s.byTool) {
    const k = r.tool.startsWith("model:") ? "AI" : r.tool;
    if (r.micros > 0) tools.set(k, (tools.get(k) ?? 0) + r.micros);
  }
  return {
    total: usd(s.totalMicros),
    byTool: [...tools].map(([k, m]) => [k, usd(m)]),
    byDay: s.byDay.filter((r) => r.micros > 0).map((r) => [dayWords(r.day), usd(r.micros)]),
    byThread: s.byThread.filter((r) => r.micros > 0).map((r) => [r.name ?? (r.threadId === goalThread ? "Goal chat" : short(r.threadId)), usd(r.micros)]),
  };
}

/** "Done on 23 December"; nothing while the goal is not over. */
function endedLine(goal: GoalRow, zone: string): string | undefined {
  const how = ENDED[goal.status];
  if (!how) return undefined;
  const line = `${how}${goal.endedAt ? ` on ${dayMonth(goal.endedAt, zone)}` : ""}`;
  // a new date on a missed goal does not start it again; only "extend" does, so the line says both
  const moved = goal.status === "missed" && goal.endedAt !== undefined && goal.deadline > goal.endedAt;
  return moved ? `${line}. Its date is now ${dayMonth(goal.deadline, zone)}, but it is not running` : line;
}

export function snapOf(g: GoalsGet, now: number, name: (k: string) => string, ids: string[], money?: SpendAnswer): GoalSnap {
  const { goal } = g;
  const zone = goal.zone || "UTC";
  // a goal is reached by a number, by a list of conditions, or when its owner says so: only the first two are counted
  const list = goal.finish.kind === "checklist";
  // a countdown has no "of": `count` says it instead, and n stays 0
  const down = countsDown(g);
  const count = countOf(g);
  const n = down ? 0 : ((list ? goal.progress.items : (goal.finish.target ?? goal.progress.target)) ?? 0);
  const got = (list ? goal.progress.itemsDone : goal.progress.value) ?? 0;
  const unit = list ? (n === 1 ? "condition met" : "conditions met") : (goal.finish.unit ?? "");
  const spend = money ? spendOf(money, goal.threadId) : { total: goal.spentMicros / 1e6, byTool: [], byDay: [], byThread: [] };
  // beside a budget stands what the budget itself counted, the number the goal stops at
  const spent = goal.budget.spendMicros ? goal.spentMicros / 1e6 : spend.total;
  const ended = endedLine(goal, zone);
  // a goal that is over has no pace: only that the number was reached is still worth saying
  const pace = down ? (count?.reached ? "The number is reached." : "") : list || (ended && got < n) ? "" : paceLine(got, n, goal.createdAt, now, goal.deadline, zone);
  const from = goal.finish.source?.label ?? ({ records: "the records", connection: "the connection", mcp: "the connected app", automation: "the automation", watch: "the watched page" } as Record<string, string>)[goal.finish.source?.kind ?? ""];
  const manual = goal.finish.source?.kind === "manual";
  const { tasks = 0, tasksDone = 0 } = goal.progress;
  const source = manual ? ", counted by hand" : from ? `, read from ${from}` : "";
  const sourceAfter = manual ? "Counted by hand." : from ? `Read from ${from}.` : "";
  const objectives: Objective[] = [
    down
      ? goal.progress.error
        ? { bold: goal.finish.line, rest: `. The number could not be read: ${goal.progress.error}` }
        : count
          ? { bold: `${count.num} ${count.label}`, rest: `${source}.${pace ? ` ${pace}` : ""}`, after: sourceAfter }
          : manual
            ? { bold: "No number set yet", rest: ".", after: "No number set yet." }
            : { bold: "No number read yet", rest: "." }
    : n === 0 && !goal.progress.error
      ? tasks > 0
        ? { bold: `${tasksDone} of ${tasks} ${tasks === 1 ? "piece" : "pieces"}`, rest: " of the plan done." }
        : { bold: "Nothing is finished yet", rest: "." }
    : manual && goal.progress.value === undefined
      ? { bold: "No number set yet", rest: `. The goal is ${n}${unit ? ` ${unit}` : ""}.`, after: "No number set yet." }
    : goal.progress.error
      ? { bold: goal.finish.line, rest: `. The number could not be read: ${goal.progress.error}` }
      : { bold: `${got} of ${n}${unit ? ` ${unit}` : ""}`, rest: `${source}.${pace ? ` ${pace}` : ""}`, after: sourceAfter },
  ];
  const pause = pauseOf(goal);
  // a goal that is over may do nothing more, and a draft may do nothing yet
  const may = (granted: boolean): string[] => (ended ? [] : goal.permissions.filter((p) => (goal.status !== "draft" && p.granted === true) === granted).map(allowsWords));
  const live = g.tasks.filter((t) => leftOpen(g, t) || (t.state !== "done" && t.state !== "canceled"));
  const now_: Now[] = live
    .filter((t) => t.assigned?.kind === "agent")
    .map((t) => {
      // the chat the work was done in, else the goal's own
      const chat = t.threadId ? { chat: { id: t.threadId, title: t.title } } : goal.threadId ? { chat: { id: goal.threadId, title: goal.title } } : {};
      if (ended) return { who: t.assigned!.id, thread: t.title, line: "Left open", state: "resting", left: true, ...chat } as Now;
      const review = t.state === "in_review" || t.state === "awaiting_approval";
      return { who: t.assigned!.id, thread: t.title, line: t.state === "doing" && !t.blocked ? "Working on it" : statusOf(t, name), state: review ? "needs" : t.state === "doing" ? "working" : "resting", ...(review ? { need: 1 } : {}), ...chat } as Now;
    });
  const mine = g.waiting.filter((w) => w.assigned?.id === goal.owner);
  const others = g.waiting.filter((w) => w.assigned?.id !== goal.owner);
  const report = g.activity.find((a) => a.kind === "report" || a.kind === "reported");
  const roster = [goal.leadAgentId, ...goal.helpers.filter((h) => h.kind === "agent").map((h) => h.id)];
  const draft: Draft = {
    sentence: { pre: goal.finish.line, mid: "", n: String(n), date: dayMonth(goal.deadline, zone) },
    teamLine: roster.map(name).join(", "), team: roster.map((k) => [k, ""]), accessLine: "", access: [], budgetLine: goal.budget.spendMicros ? `$${goal.budget.spendMicros / 1e6}` : "",
    estimate: null, rehearsalLine: "", rehearsal: "",
  };
  return {
    id: goal.id, ...(goal.projectId ? { projectId: goal.projectId } : {}), title: goal.title, sentence: goal.finish.line || goal.title, n, got, unit, day: Math.max(1, Math.floor((now - goal.createdAt) / DAY) + 1), days: Math.max(1, Math.ceil((goal.deadline - goal.createdAt) / DAY)),
    endsOn: dayMonth(goal.deadline, zone), pause, ...(manual && goal.mayCount === true && (pause.live || pause.paused) ? { counted: true } : {}), pace, started: `${goal.status === "draft" ? "Drafted" : "Started"} on ${dayMonth(goal.createdAt, zone)}`, ...(goal.status === "draft" ? { drafted: true } : {}), ...(ended ? { ended } : {}), lead: goal.leadAgentId, owner: goal.owner,
    budget: goal.budget.spendMicros ? goal.budget.spendMicros / 1e6 : null, spent, reportAt: goal.rhythm.every === "day" ? (goal.rhythm.at ?? "") : "",
    asOf: `As of ${weekdayDate(now, zone)}, ${clock(now, zone)}`,
    names: Object.fromEntries([...ids, goal.owner].map((k) => [k, k === goal.owner ? "You" : name(k)])),
    objectives, funnel: [], now: now_, ...(count ? { count } : {}), ...(goal.status === "draft" ? { plan: planOf(g, name)! } : {}),
    waiting: others.map((w) => `${w.title}${w.assigned ? `, waiting on ${name(w.assigned.id)}` : ""}.`),
    needs: mine.length ? [`You: ${mine.length} ${mine.length === 1 ? "decision" : "decisions"}.`] : [],
    learned: [], exact: [], report: report ? { by: writerOf(report) ?? goal.leadAgentId, when: when(report.at, now, zone), text: report.text } : null,
    spend,
    team: roster.map((k) => ({ id: k, name: name(k), what: "", lane: "", model: "", account: "" })), access: [], limits: [], allowed: may(true), held: may(false), runs: [], runsLine: "", runsNote: "",
    automated: null, ladder: [], draft,
  };
}

/** goals.get brings the newest 30 rows, goals.activity as many as it is asked for; a full page means there may be more. */
const FIRST = 30;
const PAGE = 50;
export function activityOf(g: GoalsGet, name: (k: string) => string): Activity {
  const { goal } = g;
  const ids = [...new Set([...idsOf(g), ...whoWrote(g.activity)])];
  return {
    rows: g.activity,
    zone: zoneOf(goal.zone),
    lead: goal.leadAgentId,
    helpers: goal.helpers.map((h) => h.id),
    unit: goal.finish.kind === "checklist" ? "" : (goal.finish.unit ?? ""),
    ...(countsDown(g) ? { down: { target: goal.finish.target ?? goal.progress.target ?? 0 } } : {}),
    target: countsDown(g) ? 0 : (goal.finish.kind === "checklist" ? goal.progress.items : (goal.finish.target ?? goal.progress.target)) ?? 0,
    tasks: Object.fromEntries(g.tasks.map((t) => [t.taskId, { title: t.title, ...(t.assigned ? { who: t.assigned.id } : {}) }])),
    names: Object.fromEntries(ids.map((k) => [k, name(k)])),
    more: g.activity.length >= FIRST,
  };
}
/** Everybody a history names: who did each thing, and who its sentences speak of. */
const whoWrote = (rows: ActivityRow[]): string[] => rows.flatMap((r) => [...(r.by ? r.by.split(">") : []), ...[...(r.tpl ?? "").matchAll(/\{who:([^}]+)\}/g)].map((m) => m[1]!)]);

/** Who wrote a row: "agent>person" is the agent's own words, and the server is nobody. */
const writerOf = (r: ActivityRow): string | undefined => /^(agt|usr)_[^>]*/.exec(r.by ?? "")?.[0];

/** The ids a goal names, to look up names for. */
const idsOf = (g: GoalsGet): string[] => [...new Set([g.goal.leadAgentId, ...(g.goal.pausedBy ? [g.goal.pausedBy] : []), ...g.goal.helpers.map((h) => h.id), ...g.tasks.flatMap((t) => (t.assigned ? [t.assigned.id] : [])), ...g.waiting.flatMap((w) => (w.assigned ? [w.assigned.id] : [])), ...(g.draftPlan ?? []).map((p) => p.assigned.id)])];

type Call = (cap: string, input: unknown) => Promise<unknown>;

type Named = (k: string) => string;
/** The agents' names one client has read, and the ids it asked for. Kept by client, so one Space's names never show in another. */
const books = new WeakMap<Call, { names: Record<string, string>; asked: Set<string> }>();

/** The writers this goal shows whose names no list gives this person: an agent closed to them, or deleted. */
async function nameWriters(call: Call, ids: string[], goalId: string): Promise<void> {
  if (!ids.length) return;
  try {
    const r = (await call("access.principals.list", { ids, goalId })) as { principals?: { id: string; name: string }[] };
    learnNames(r.principals ?? []);
  } catch { // standard-ok: the other names still show
  }
}

/** The names of all agents; read again when a goal names an agent that was not asked for yet (one made since). */
async function namesOf(call: Call | undefined, ids: string[], goalId: string): Promise<Record<string, string>> {
  if (!call) return {};
  const book = books.get(call);
  if (book && ids.every((id) => !id.startsWith("agt_") || id in book.names || book.asked.has(id))) return book.names;
  try {
    const r = (await call("agents.list", { teammates: "include", limit: 500 })) as { agents?: { agentId: string; name: string; face?: string }[] }; // a goal's agents belong to its project, and are left out unless asked for
    knowFaces(r.agents ?? []);
    const names = Object.fromEntries((r.agents ?? []).map((a) => [a.agentId, a.name]));
    await nameWriters(call, ids.filter((id) => id.startsWith("agt_") && !(id in names) && !knowsName(id)), goalId);
    books.set(call, { names, asked: new Set([...(book?.asked ?? []), ...ids]) });
    return names;
  } catch { // standard-ok: a goal still opens when the names cannot be read
    return book?.names ?? {};
  }
}

/** The goal's project money from the engine's cost log; a goal with no project, or a Space that cannot answer yet, keeps the goal's own spend. */
async function moneyOf(call: Call | undefined, g: GoalsGet): Promise<SpendAnswer | undefined> {
  if (!call || !g.goal.projectId) return undefined;
  try {
    return (await call("engine.spend.by_project", { projectId: g.goal.projectId })) as SpendAnswer;
  } catch { // standard-ok: no answer keeps the goal's own spend
    return undefined;
  }
}

/** A project's name and its goal: the one that runs. When all are over, who may change the project gets "ended" and may add another; anyone else gets the latest. Only the goals this person may open come back, so an empty list alone does not say there is none. */
/** The people and agents on a project with their names, who else could be added, and whether this person may add. */
async function crewOf(a: unknown, projectId: string, call: Call | undefined): Promise<Crew> {
  const rows = (a as { members?: { principal: string; kind: CrewRow["kind"]; role: string }[] } | null)?.members ?? [];
  if (!call) return { projectId, members: [], others: [], canAdd: false };
  const canAdd = await call("access.reach", { items: [{ type: "project", id: projectId }] }).then((r) => (r as { items: { level?: string }[] }).items[0]?.level === "manage", () => false);
  const read = <T>(cap: string, input: unknown, pick: (r: unknown) => T[]): Promise<T[]> => call(cap, input).then(pick, () => []);
  const [named, people, agents] = await Promise.all([
    read("access.principals.list", { ids: rows.map((m) => m.principal) }, (r) => (r as { principals?: { id: string; name: string }[] }).principals ?? []),
    canAdd ? read("members.list", { limit: 500 }, (r) => (r as { people?: { id: string; name: string }[] }).people ?? []) : Promise.resolve([]),
    read("agents.list", { teammates: "include", limit: 500 }, (r) => (r as { agents?: { agentId: string; name: string; face?: string; projectId?: string }[] }).agents ?? []),
  ]);
  knowFaces(agents);
  const names = new Map([...people, ...named, ...agents.map((x) => ({ id: x.agentId, name: x.name }))].map((p) => [p.id, p.name]));
  const on = new Set(rows.map((m) => m.principal));
  const others: CrewRow[] = canAdd
    ? [...people.map((p): CrewRow => ({ id: p.id, name: p.name, kind: "person" })), ...agents.filter((x) => !x.projectId).map((x): CrewRow => ({ id: x.agentId, name: x.name, kind: "agent" }))].filter((p) => !on.has(p.id))
    : [];
  return { projectId, members: rows.map((m) => ({ id: m.principal, name: names.get(m.principal) ?? "Someone", kind: m.kind, role: m.role })), others, canAdd };
}

async function goalOfProject(a: unknown, projectId: string, call: Call | undefined): Promise<OfProject> {
  const name = (a as { project?: { title?: string } } | null)?.project?.title ?? "";
  if (!call) return { name, none: "unknown" };
  const { goals } = (await call("goals.list", { scope: "project", projectId })) as { goals: { id: string; status: string; title?: string }[] };
  const running = goals.find((g) => !OVER.has(g.status));
  if (running) return { name, goal: running.id };
  // only who runs the project is told how many there are; for anyone else the server refuses, and the page does not claim to know
  const all = await call("goals.count", { projectId }).then((c) => (c as { count: number }).count, () => null);
  const last = goals[0];
  if (last) return offersGoal(all, goals) ? { name, none: "ended", last: { id: last.id, title: last.title ?? "" } } : { name, goal: last.id };
  return { name, none: all === null ? "unknown" : all > 0 ? "hidden" : "yes" };
}

/**
 * The maps. The live provider hands each answer the app's own `call`, and with it the agents' names and the project's money are read; `own` is for a caller that runs a map without the provider.
 * A surface-level answer is built from one goals.get, so a read and the next always agree.
 */
export function createMaps(own?: Call): LiveMaps {
  const namer = async (call: Call | undefined, ids: string[], goalId: string): Promise<Named> => {
    const d = await namesOf(call, ids, goalId);
    return (k) => whoName(k, d[k]);
  };
  const goal: LiveMap = { cap: "goals.get", input: (i) => ({ goalId: (i as { id: string }).id }) };
  const act = (cap: string, input: (i: Record<string, unknown>) => unknown): LiveMap => ({ cap, input: (i) => input(i as Record<string, unknown>), out: () => ({ ok: true }) });
  return {
    get: {
      "goal.snap": {
        ...goal,
        out: async (a, _i, _also, call = own) => {
          const g = a as GoalsGet;
          const ids = [...new Set([...idsOf(g), ...whoWrote(g.activity)])]; // also who signed the latest report
          const [d, money, stuck, mine] = await Promise.all([namesOf(call, ids, g.goal.id), moneyOf(call, g), stuckOf(call, g), mineOf(call, g)]);
          return { ...snapOf(g, asOf(g), (k) => whoName(k, d[k]), [...ids, ...Object.keys(d)], money), ...(stuck ? { stuck } : {}), mine };
        },
      },
      "goal.crew": { cap: "projects.members.list", input: (i) => ({ projectId: (i as { projectId: string }).projectId }), out: (a, i, _also, call = own) => crewOf(a, (i as { projectId: string }).projectId, call) },
      "goal.of_project": { cap: "projects.get", input: (i) => ({ projectId: (i as { projectId: string }).projectId }), out: (a, i, _also, call = own) => goalOfProject(a, (i as { projectId: string }).projectId, call) },
      "goal.pieces": { ...goal, out: async (a, _i, _also, call = own) => piecesOf(a as GoalsGet, await namer(call, idsOf(a as GoalsGet), (a as GoalsGet).goal.id)) },
      "goal.board": {
        cap: "goals.board.list",
        input: (i) => ({ goalId: (i as { id: string }).id }),
        out: async (a, i, _also, call = own) => {
          const b = a as BoardAnswer;
          return boardFrom(b, await namer(call, [...b.questions, ...b.decisions, ...b.facts].flatMap((l) => [l.by.id, ...(l.waitingOn ? [l.waitingOn.id] : [])]), (i as { id: string }).id));
        },
      },
      "goal.activity": { ...goal, out: async (a, _i, _also, call = own) => activityOf(a as GoalsGet, await namer(call, [...idsOf(a as GoalsGet), ...whoWrote((a as GoalsGet).activity)], (a as GoalsGet).goal.id)) },
      "goal.activity.earlier": {
        cap: "goals.activity",
        input: (i) => ({ goalId: (i as { id: string }).id, before: (i as { before: number }).before, limit: PAGE }),
        out: (a) => {
          const rows = (a as { activity: ActivityRow[] }).activity;
          return { rows, more: rows.length >= PAGE };
        },
      },
      "goal.notes": { ...goal, out: () => ({}) as Record<WhoId, Note[]> },
    },
    act: {
      "goal.answer": act("tasks.act", (i) => ({ taskId: i.task, action: i.key, ...(i.note ? { note: i.note } : {}) })),
      "goal.crew.add": act("projects.members.set", (i) => ({ projectId: i.projectId, principal: i.principal, role: "member", idempotencyKey: `${i.projectId}:add:${i.principal}:${mintUuid()}` })),
      "goal.assign": act("tasks.assign", (i) => ({ taskId: i.piece, slot: "assigned", to: { kind: String(i.to).startsWith("agt_") ? "agent" : "person", id: i.to } })),
      "goal.budget": {
        ...act("goals.update", (i) => i),
        // a budget is saved whole, so the limit on turns the page does not show goes along
        input: async (i, call = own) => {
          const { id, value } = i as { id: string; value: unknown };
          const now = (await call?.("goals.get", { goalId: id })) as GoalsGet | undefined;
          return { goalId: id, budget: { ...now?.goal.budget, spendMicros: Math.round(Number(value) * 1e6) } };
        },
      },
      "goal.number": act("goals.number.set", (i) => ({ goalId: i.id, value: i.value })),
      // a person adds the project's goal: the same input as the app's own New goal, led by the project's lead agent, else the Chief of Staff
      "goal.add": {
        cap: "goals.create",
        input: async (i, call = own) => {
          const { projectId, title, days, now } = i as { projectId: string; title: string; days: number; now: number };
          const { leadAgentId } = (await call?.("projects.teammates.list", { projectId })) as CapMap["projects.teammates.list"]["out"];
          const lead = leadAgentId ?? assistantOf(await call?.("agents.list", { section: "personal", limit: 100 }))?.agentId ?? "";
          return { ...goalInput({ title, outcome: "", leadAgentId: lead, days }, now), projectId };
        },
        out: () => ({ ok: true }),
      },
      "goal.pause": act("goals.pause", (i) => ({ goalId: i.id })),
      "goal.resume": act("goals.resume", (i) => ({ goalId: i.id })),
      "goal.go": act("goals.confirm", (i) => ({ goalId: i.id })),
      "goal.board.add": act("goals.board.add", (i) => ({ goalId: i.id, kind: i.kind, text: i.text })),
    },
  };
}

export const maps: LiveMaps = createMaps();
