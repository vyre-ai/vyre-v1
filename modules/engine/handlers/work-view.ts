// The one read of the work beside a chat: who is at work and how each one stands, what is still missing, the plan and the numbers. Every place that shows the work reads this, so no two can disagree.
// Done is only said when it is known: there was work, all of it ended well, no question, approval or step is open, and every source could be read. A source that could not be read is itself missing ("unknown").
// `at` gives a past moment: what had not begun is not there, what ended later was working. Steps and lists are kept only as they are now, so a past moment has none.
import { OWN_THREAD } from "../../../agent/src/turn-engine/home-turn.ts";
import { agentDisplay } from "../agent-names.ts";
import { ensure } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";
import { liveTurns } from "./bridge.ts";
import { crewStatus } from "./crew-status.ts";
import type { Member } from "./crew-status.ts";
import { ensureExtra } from "./extra/schema.ts";
import { ensureInfo } from "./extra/reply-info.ts";
import { RUNNING_NOW } from "./extra/turns.ts";
import { num, optNum, optStr, rows, str } from "./extra/util.ts";
import type { Row } from "./extra/util.ts";
import { figuresOf } from "./figures.ts";
import type { Figures } from "./figures.ts";
import { inTheChat } from "./in-the-chat.ts";
import { answerOf, stopsWork, waitsFor } from "./work-clock.ts";
import type { Answer, Kept, WaitsFor } from "./work-clock.ts";
import { byHand, openAt, pieceAt } from "./work-piece.ts";
import type { Question, Span } from "./work-piece.ts";

export type WorkState = "working" | "needs_you" | "waiting" | "failed" | "stopped" | "done";
export interface WorkRow {
  kind: "agent" | "teammate" | "helper" | "command";
  id: string;
  agentId?: string;
  name: string;
  state: WorkState;
  /** What it does now, in plain words. */
  step?: string;
  /** Steps of its own list. */
  count?: { done: number; total: number };
  startedAt: number;
  endedAt?: number;
  /** Left out where nobody measured it. The cost is only the reader's own. */
  tokensIn?: number;
  tokensOut?: number;
  costMicros?: number;
  /** What an agent that needs a person waits for. */
  waitsFor?: WaitsFor;
  /** The answer it is on, from the last message a person wrote: the time it worked, waiting left out, and what that used. */
  answer?: Answer;
}
export interface Missing {
  kind: "question" | "asked" | "step" | "working" | "waiting" | "failed" | "stopped" | "unknown";
  /** The row it is about. */
  rowId?: string;
  agentId?: string;
  text?: string;
  messageId?: string;
  blockId?: string;
  taskId?: string;
}
type Step = { text: string; state: "open" | "done" | "waiting" };
export interface WorkView {
  at: number;
  /** false: a past moment */
  now: boolean;
  startedAt?: number;
  done: boolean;
  missing: Missing[];
  rows: WorkRow[];
  /** Rows left out of a very long list; `missing` still counts them. */
  moreRows?: number;
  top?: { agentId: string; name: string; state: WorkState; step?: string };
  plan: Array<{ agentId: string; steps: Step[] }>;
  numbers?: Figures;
}

const MAX_ROWS = 300;
/** A command shorter than this that went well is not worth a row. */
const SHORT = 3000;
const WORST: readonly WorkState[] = ["working", "needs_you", "waiting", "failed", "stopped", "done"];
const worst = (all: readonly WorkState[]): WorkState => WORST.find((s) => all.includes(s)) ?? "done";
const isOpen = (s: WorkState): boolean => s === "working" || s === "needs_you" || s === "waiting";

/** One turn, or one request that has no turn yet, as it stood at the moment asked about. */
interface Try extends Span {
  agentId: string;
  asker: string;
  state: WorkState;
  turn?: Row;
  /** What it was for: the message, or its own row when nobody wrote. Every try of one request has the same. */
  request: string;
  sentAt: number;
  /** A person wrote it. An answer to a question is not that: it belongs to the request that asked, and takes the place of no other failure. */
  byHand: boolean;
  /** When it was sent to cut in on what ran (Send now). */
  cutsIn?: number;
  /** It was stopped by a message that cut in, or by a Stop pressed the same way. */
  cut: boolean;
  /** When it ended, only where that was written down. */
  endedAt?: number;
  /** The approval or the question card it waits for. */
  taskId?: string;
}

const ENDED: Readonly<Record<string, WorkState>> = { completed: "done", failed: "failed", cancelled: "stopped" };

function triesAt(ctx: EngineCtx, threadId: string, queue: readonly Row[], at: number, now: boolean): { tries: Try[]; begun: Set<number> } {
  const turns = rows(ctx, "SELECT * FROM engine_turns WHERE thread_id = ? ORDER BY started_at, rowid", threadId);
  const live = new Set(rows(ctx, `SELECT t.turn_id FROM engine_turns t WHERE t.thread_id = ? AND ${RUNNING_NOW}`, threadId, ctx.now()).map((r) => str(r["turn_id"])));
  const waits = new Map(rows(ctx, "SELECT turn_id, task_id FROM engine_waits WHERE thread_id = ? AND resolution IS NULL", threadId).map((r) => [str(r["turn_id"]), str(r["task_id"])]));
  const parks = new Map(rows(ctx, "SELECT p.* FROM engine_turn_parks p JOIN engine_turns t ON t.turn_id = p.turn_id WHERE t.thread_id = ?", threadId).map((r) => [str(r["turn_id"]), r]));
  const queueRow = (t: Row): number => num(t["row_qseq"] ?? t["qseq"]);
  const firstTurn = new Map<number, number>();
  for (const t of turns) if (!firstTurn.has(queueRow(t))) firstTurn.set(queueRow(t), num(t["started_at"]));

  const queued = new Map(queue.map((q) => [num(q["qseq"]), q]));
  const typed = new Set(byHand(ctx, threadId, queue).map((q) => num(q["qseq"])));
  const byId = new Map(turns.map((t) => [str(t["turn_id"]), t]));
  /** A wake that is tried again has no message to know it by: it is what its first try was. */
  const firstOf = (t: Row): Row => {
    const seen = new Set<Row>();
    let first = t;
    for (let was = byId.get(str(t["retry_of"])); was && !seen.has(was); was = byId.get(str(was["retry_of"]))) seen.add((first = was));
    return first;
  };
  const about = (qseq: number, t?: Row): Pick<Try, "request" | "sentAt" | "byHand" | "cutsIn" | "cut"> => {
    const q = queued.get(qseq);
    const message = optStr(q?.["message_id"]);
    return {
      request: message ?? `row ${t ? queueRow(firstOf(t)) : qseq}`,
      sentAt: q ? num(q["sent_at"]) : num(t?.["started_at"]),
      byHand: typed.has(qseq),
      ...(q?.["kind"] === "interrupt" ? { cutsIn: num(q["enqueued_at"]) } : {}),
      cut: q?.["stop_reason"] === "interrupt",
    };
  };

  /** The job got a thread of its own, and that thread says how it stands: here it was not stopped, and it is not done. */
  const moved = (qseq: number): boolean => queued.get(qseq)?.["stop_reason"] === OWN_THREAD;

  const tries: Try[] = [];
  const begunBy = turns.filter((t) => num(t["started_at"]) <= at);
  begunBy.forEach((t, i) => {
    const id = str(t["turn_id"]);
    const from = num(t["started_at"]);
    const to = optNum(t["ended_at"]);
    const base = { agentId: str(t["agent_id"]), asker: str(t["asker"]), from, turn: t, ...about(queueRow(t), t) };
    if (t["state"] === "waiting") {
      const next = begunBy.slice(i + 1).find((x) => x["agent_id"] === t["agent_id"] && x["asker"] === t["asker"]);
      const park = parks.get(id);
      const taskId = waits.get(id) ?? optStr(park?.["task_id"]) ?? optStr(park?.["block_id"]);
      // it went on in a later turn: that one says how it stands
      if (next && !waits.has(id)) tries.push({ ...base, to: num(next["started_at"]), state: "done" });
      else tries.push({ ...base, state: taskId === undefined ? "waiting" : "needs_you", ...(taskId === undefined ? {} : { taskId }) });
    } else if (to !== undefined && to <= at && moved(queueRow(t))) {
      return;
    } else if (to !== undefined) {
      tries.push(to > at ? { ...base, state: "working" } : { ...base, to, endedAt: to, state: ENDED[str(t["state"])] ?? "stopped" });
    } else if (live.has(id)) tries.push({ ...base, state: "working" });
    // its server went away: nobody works on it, and when it stopped was not written down
    else tries.push({ ...base, to: from, state: "stopped" });
  });
  for (const q of queue) {
    const from = num(q["enqueued_at"]);
    if (from > at) continue;
    const base = { agentId: str(q["agent_id"]), asker: str(q["from_principal"]), from, ...about(num(q["qseq"])) };
    const begun = firstTurn.get(num(q["qseq"]));
    const state = str(q["state"]);
    if (moved(num(q["qseq"])) && (begun === undefined || begun <= at)) continue;
    if (now && (state === "queued" || state === "paused")) tries.push({ ...base, state: "waiting" });
    else if (begun !== undefined) tries.push(begun > at ? { ...base, state: "waiting" } : { ...base, to: begun, state: "done" });
    else if (state === "queued" || state === "paused") tries.push({ ...base, state: "waiting" });
    else if (state === "running" || state === "stopping") tries.push({ ...base, state: "working" });
    else if (state === "cancelled" && q["stop_reason"]) tries.push({ ...base, to: from, state: "stopped" });
  }
  return { tries, begun: new Set(firstTurn.keys()) };
}

/** Did a later try take the place of this one, that failed or was stopped? The same request once more, whoever pressed it; what the same person wrote when it was over; or the message they cut it off with. */
const replacedBy = (bad: Try, t: Try): boolean => {
  if (t === bad) return false;
  if (t.request === bad.request) return t.from > bad.from;
  if (t.asker !== bad.asker || bad.endedAt === undefined) return false;
  if (t.byHand && t.sentAt >= bad.endedAt) return true;
  return bad.state === "stopped" && bad.cut && t.cutsIn !== undefined && t.cutsIn >= bad.from;
};

/** How an agent stands: the worst of all its requests. A good answer to one, also to a later one of the same person, does not hide that another failed. */
function standing(tries: readonly Try[]): WorkState {
  // a request that became a turn is told by the turn
  const told = tries.filter((t) => t.turn !== undefined || t.state !== "done");
  return worst(told.filter((t) => (t.state !== "failed" && t.state !== "stopped") || !told.some((x) => replacedBy(t, x))).map((t) => t.state));
}

/** When each turn of the chat stopped to wait, and what of its reading came from the cache. */
function keptOf(ctx: EngineCtx, threadId: string): Map<string, Kept> {
  const kept = new Map<string, Kept>();
  const parks = "SELECT turn_id, at FROM engine_waits WHERE thread_id = ? UNION ALL SELECT p.turn_id, p.at FROM engine_turn_parks p JOIN engine_turns t ON t.turn_id = p.turn_id WHERE t.thread_id = ?";
  for (const r of rows(ctx, parks, threadId, threadId)) kept.set(str(r["turn_id"]), { parkedAt: num(r["at"]) });
  const noted = "SELECT turn_id, json_extract(info, '$.parkedAt') AS parked, json_extract(info, '$.cacheReadTokens') AS cached FROM engine_turn_info WHERE thread_id = ? AND info IS NOT NULL AND json_valid(info)";
  for (const r of rows(ctx, noted, threadId)) {
    const id = str(r["turn_id"]);
    const parkedAt = optNum(r["parked"]) ?? kept.get(id)?.parkedAt;
    const cachedIn = optNum(r["cached"]);
    kept.set(id, { ...(parkedAt === undefined ? {} : { parkedAt }), ...(cachedIn === undefined ? {} : { cachedIn }) });
  }
  return kept;
}

async function agentRow(ctx: EngineCtx, agentId: string, tries: readonly Try[], questions: readonly Question[], open: readonly Question[], kept: ReadonlyMap<string, Kept>, at: number): Promise<WorkRow> {
  const stands = standing(tries);
  const state = open.length > 0 && stands !== "working" ? "needs_you" : stands;
  const turns = tries.filter((t) => t.turn !== undefined);
  const ended = turns.filter((t) => optNum(t.turn!["ended_at"]) !== undefined && num(t.turn!["ended_at"]) <= at).map((t) => t.turn!);
  const me = ctx.actingFor ?? ctx.principal.id;
  const own = ended.filter((t) => t["asker"] === me);
  const sum = (list: readonly Row[], col: string): number => list.reduce((n, t) => n + num(t[col]), 0);
  const ends = tries.flatMap((t) => t.to ?? []);
  const answer = answerOf({ db: ctx.db, tries, cards: questions, kept, me, at });
  return {
    kind: "agent",
    id: agentId,
    agentId,
    name: (await agentDisplay((cap, i) => ctx.call(cap, i), agentId)).name,
    state,
    startedAt: Math.min(...(turns.length ? turns : tries).map((t) => t.from)),
    ...(isOpen(state) || ends.length === 0 ? {} : { endedAt: Math.max(...ends) }),
    ...(ended.length ? { tokensIn: sum(ended, "tokens_in"), tokensOut: sum(ended, "tokens_out") } : {}),
    ...(own.length ? { costMicros: sum(own, "cost_micros") } : {}),
    ...(state === "needs_you" ? { waitsFor: waitsFor(open, tries.some((t) => t.state === "needs_you" && t.taskId !== undefined)) } : {}),
    ...(answer ? { answer } : {}),
  };
}

/** The same row as it stood at the moment asked about; nothing when it had not begun, or was over before this work. */
function asOf(r: WorkRow, at: number, start: number): WorkRow | undefined {
  if (r.startedAt > at) return undefined;
  if (r.endedAt !== undefined && r.endedAt > at) {
    const { endedAt: _later, tokensIn: _in, tokensOut: _out, costMicros: _cost, step: _step, waitsFor: _waits, answer: _answer, ...then } = r;
    return { ...then, state: "working" };
  }
  return isOpen(r.state) || (r.endedAt ?? r.startedAt) >= start ? r : undefined;
}

function memberRow(m: Member, commands: ReadonlySet<string>): WorkRow {
  const kind = m.kind === "teammate" ? "teammate" : commands.has(m.id) ? "command" : "helper";
  // nothing measures what a subagent or a command used: it has no number, not a zero
  const measured = m.kind !== "subagent" && m.tokensIn + m.tokensOut > 0;
  return {
    kind,
    id: m.id,
    agentId: m.agentId,
    name: m.name ?? m.title,
    state: m.state,
    ...(m.step ? { step: m.step } : {}),
    startedAt: m.startedAt,
    ...(m.endedAt === undefined ? {} : { endedAt: m.endedAt }),
    ...(measured ? { tokensIn: m.tokensIn, tokensOut: m.tokensOut } : {}),
    ...(measured && m.costMicros > 0 ? { costMicros: m.costMicros } : {}),
  };
}

const NODE: Readonly<Record<string, WorkState>> = { queued: "working", running: "working", waiting: "waiting", paused: "waiting", succeeded: "done", failed: "failed", stopped: "stopped" };
type Found = { roots: Array<{ runId: string; status: string; startedAt: number; endedAt?: number; name?: string; whoId?: string }> };
type Asked = { items: Array<{ task: { id: string; title: string; createdAt: number }; handledBy?: string }> };

/** The open lists the reader's agents keep for them. Another person's list is theirs. */
function plansOf(ctx: EngineCtx, threadId: string): WorkView["plan"] {
  const me = ctx.actingFor ?? ctx.principal.id;
  return rows(ctx, "SELECT agent_id, steps FROM engine_keep WHERE thread_id = ? AND person = ? ORDER BY at", threadId, me).map((r) => ({ agentId: str(r["agent_id"]), steps: JSON.parse(str(r["steps"])) as Step[] }));
}

function missingOf(o: { rows: readonly WorkRow[]; asks: readonly Question[]; asked: Asked["items"]; held: ReadonlyMap<string, string[]>; plan: WorkView["plan"]; unread: readonly string[] }): Missing[] {
  const listed = new Set(o.asked.map((x) => x.task.id));
  const asking = new Set(o.asks.map((q) => q.agentId));
  return [
    ...o.asks.map((q): Missing => ({ kind: "question", agentId: q.agentId, text: q.text, messageId: q.messageId, ...(q.blockId ? { blockId: q.blockId } : {}), ...(q.taskId ? { taskId: q.taskId } : {}) })),
    ...o.asked.map((x): Missing => ({ kind: "asked", text: x.task.title, taskId: x.task.id })),
    ...o.plan.flatMap((p) => p.steps.filter((s) => s.state !== "done").map((s): Missing => ({ kind: "step", agentId: p.agentId, text: s.text }))),
    ...o.rows.flatMap((r): Missing[] => {
      if (r.state === "done") return [];
      const about = { rowId: r.id, ...(r.agentId ? { agentId: r.agentId } : {}), text: r.name };
      if (r.state !== "needs_you") return [{ kind: r.state, ...about }];
      // what it waits for is already named above
      const named = r.kind === "agent" && (asking.has(r.id) || (o.held.get(r.id) ?? []).some((t) => listed.has(t)));
      return named ? [] : [{ kind: "asked", ...about }];
    }),
    ...o.unread.map((text): Missing => ({ kind: "unknown", text })),
  ];
}

async function view(ctx: EngineCtx, input: { threadId: string; at?: number }): Promise<WorkView> {
  ensure(ctx.db);
  ensureExtra(ctx.db);
  ensureInfo(ctx.db);
  const { threadId } = input;
  const now = input.at === undefined || input.at >= ctx.now();
  const at = now ? ctx.now() : input.at!;
  const unread: string[] = [];
  // `quiet`: what is missing then is only not shown, and says nothing about the work
  const read = async <T>(what: string, run: () => Promise<T>, none: T, quiet = false): Promise<T> => {
    try {
      return await run();
    } catch (e) {
      ctx.log.warn("work beside the chat: a source could not be read", { threadId, what, error: e instanceof Error ? e.message : String(e) });
      if (!quiet) unread.push(what);
      return none;
    }
  };
  const [crew, tree, needs, live, numbers] = await Promise.all([
    read("Helpers", async () => (await crewStatus(ctx, { threadId })).members, [] as Member[]),
    read("Commands", async () => ((await ctx.call("runs.tree.find", { threadId, kind: "terminal", limit: 100 })) as Found).roots, [] as Found["roots"]),
    read("Approvals", async () => ((await ctx.call("tasks.needs_you", { askedIn: threadId })) as Asked).items, [] as Asked["items"]),
    now ? read("Live steps", async () => (await liveTurns(ctx, { threadId })).turns, [], true) : [],
    read("Numbers", async () => figuresOf(ctx, { threadId, ...(now ? {} : { at }) }), undefined, true),
  ]);
  const commands = new Set(rows(ctx, "SELECT call_id FROM engine_own_subagent WHERE thread_id = ? AND command = 1", threadId).map((r) => `sub_${str(r["call_id"]).replace(/[^A-Za-z0-9]/g, "")}`));
  const others: WorkRow[] = [
    ...crew.map((m) => memberRow(m, commands)),
    ...tree.map((n): WorkRow => ({ kind: "command", id: n.runId, ...(n.whoId ? { agentId: n.whoId } : {}), name: n.name ?? "A command", state: NODE[n.status] ?? "stopped", startedAt: n.startedAt, ...(n.endedAt === undefined ? {} : { endedAt: n.endedAt }) })),
  ];
  // a message reaches the queue a moment after it was written; a Stop in that moment would make it look like new work
  const queue = rows(ctx, "SELECT q.*, MIN(q.enqueued_at, COALESCE(m.at, q.enqueued_at)) AS sent_at FROM engine_thread_queue q LEFT JOIN engine_messages m ON m.id = q.message_id WHERE q.thread_id = ? ORDER BY q.qseq", threadId);
  const { tries, begun } = triesAt(ctx, threadId, queue, at, now);
  const work: Span[] = [...tries, ...others.filter((r) => r.startedAt <= at).map((r) => ({ from: r.startedAt, ...(isOpen(r.state) ? {} : { to: r.endedAt ?? r.startedAt }) }))];
  const piece = await pieceAt(ctx, { threadId, at, work, queue, begun });
  if (piece.unread) unread.push("Messages");
  const start = piece.start ?? Infinity;
  // its card is answered and it has not gone on yet: nothing is asked of anybody any more
  const closed = new Set(piece.questions.flatMap((q) => (q.blockId !== undefined && !openAt(q, at) ? [q.blockId] : [])));
  for (const t of tries) if (t.state === "needs_you" && t.taskId !== undefined && closed.has(t.taskId)) t.state = "waiting";

  // an answer is posted in the person's name, and is no new request that takes the place of another one
  const answers = new Set(piece.questions.flatMap((q) => q.answerId ?? []));
  for (const t of tries) if (answers.has(t.request)) t.byHand = false;

  const mine = tries.filter((t) => isOpen(t.state) || t.from >= start || (t.to ?? at) > start);
  const cards = piece.questions.filter((q) => q.blockId !== undefined && openAt(q, at));
  // its turn still runs, and it put up a card that only a person can close: it waits, whatever the turn says
  for (const t of mine) {
    const card = t.state === "working" && t.turn ? cards.find((q) => q.agentId === t.agentId && q.from >= t.from && stopsWork(q)) : undefined;
    if (card) Object.assign(t, { state: "needs_you", taskId: card.taskId ?? card.blockId });
  }
  const working = new Set(mine.filter((t) => t.state === "working").map((t) => t.agentId));
  const plain = piece.questions.filter((q) => q.blockId === undefined && openAt(q, at) && !working.has(q.agentId) && !cards.some((c) => c.agentId === q.agentId));
  const asks = [...cards, ...plain].sort((a, b) => a.from - b.from);
  const asked = needs.filter((x) => x.handledBy === undefined && x.task.createdAt <= at);

  const kept = keptOf(ctx, threadId);
  const of = (list: readonly Question[], id: string): Question[] => list.filter((q) => q.agentId === id);
  const agents = await Promise.all([...new Set(mine.map((t) => t.agentId))].map((id) => agentRow(ctx, id, mine.filter((t) => t.agentId === id), of(piece.questions, id), of(asks, id), kept, at)));
  const plan = now ? plansOf(ctx, threadId) : [];
  for (const r of agents) {
    const step = live.find((t) => t.agentId === r.agentId && t.step)?.step;
    if (r.state === "working" && step) r.step = step;
    const steps = plan.find((p) => p.agentId === r.agentId)?.steps;
    if (steps?.length) r.count = { done: steps.filter((s) => s.state === "done").length, total: steps.length };
  }
  const byStart = (a: WorkRow, b: WorkRow): number => a.startedAt - b.startedAt;
  const rest = others
    .flatMap((r) => asOf(r, at, start) ?? [])
    .filter((r) => !(r.kind === "command" && r.state === "done" && r.endedAt !== undefined && r.endedAt - r.startedAt < SHORT));
  const all = [...agents.sort(byStart), ...rest.sort(byStart)];
  const held = new Map([...new Set(mine.map((t) => t.agentId))].map((id) => [id, mine.flatMap((t) => (t.agentId === id && t.taskId ? [t.taskId] : []))]));
  const missing = missingOf({ rows: all, asks, asked, held, plan, unread });
  const first = (["working", "needs_you", "waiting"] as const).flatMap((s) => agents.find((r) => r.state === s) ?? [])[0];
  return {
    at,
    now,
    ...(piece.start === undefined ? {} : { startedAt: piece.start }),
    done: all.length > 0 && missing.length === 0,
    missing,
    rows: all.slice(0, MAX_ROWS),
    ...(all.length > MAX_ROWS ? { moreRows: all.length - MAX_ROWS } : {}),
    ...(first ? { top: { agentId: first.id, name: first.name, state: first.state, ...(first.step ? { step: first.step } : {}) } } : {}),
    plan,
    ...(numbers ? { numbers } : {}),
  };
}

export const workView = inTheChat("view", view);
