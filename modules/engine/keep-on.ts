// The net under "an agent stops too early" (owner, 28 Dec 2026). An agent keeps a short list of the open steps of what a person asked (engine.steps.keep). When its answer ends while a step is still open and
// nothing is waited for, it is started again by itself. It reads only what is saved, so a restart gives the same answer, and each going-on is tied to the one answer it follows, so it never starts twice.
// It ends by itself: two rounds that bring nothing new, or the ceiling one turn may use, give one line that names the open step. Only the person's own message starts the count again, and their Stop ends it.
import { BRIDGE_PREFIX } from "./handlers/bridge.ts";
import type { AgentPost } from "./handlers/bridge.ts";
import { effectiveCeiling } from "./handlers/checkpoint.ts";
import { ensureInfo } from "./handlers/extra/reply-info.ts";
import { ensureExtra } from "./handlers/extra/schema.ts";
import { may, together } from "./handlers/wait-ended.ts";
import type { WaitChat } from "./handlers/wait-ended.ts";
import { chatOfHold, noteForRow } from "./held-notes.ts";
import { backgroundOf } from "./own-subagents.ts";
import { actorOf, ensure, raise } from "./projections.ts";
import type { Db, EngineCtx } from "./projections.ts";
import { sha256Hex } from "../../kernel/src/log/hash.ts";
import { inQuotes } from "../../lib/in-quotes.ts";
import type { TurnEngine } from "../../agent/src/turn-engine/engine.ts";
import type { ToolTrace } from "../../agent/src/turn-engine/types.ts";
import { crutchFired } from "../../lib/crutches.ts";

export interface Step {
  text: string;
  state: "open" | "done" | "waiting";
}
export interface Kept {
  threadId: string;
  agentId: string;
  person: string;
}
type Row = Record<string, unknown>;
type Call = (cap: string, input: Record<string, unknown>, as: string) => Promise<unknown>;

export const GOON = "goon:";
/** Rounds that bring nothing new before it stops. */
const EMPTY_ROUNDS = 2;
/** A job in the background is waited for this long after its last sign of life. Its end wakes the agent; one that never ends (a dev server) must not hold the open steps up for ever. */
const JOB_WAIT = 10 * 60_000;
const STEPS_TOOL = /(^|_)steps_keep$/;
/** Calls that hand the next word to somebody else: an answer that ends on one of them waits. */
const HANDS_OVER = /(^|_)(ask_question|plan_propose|wait_for|handoff|vault_request|vault_connect|task_ask|task_submit)$/;

const stepsOf = (json: unknown): Step[] => {
  const v: unknown = JSON.parse(String(json));
  return Array.isArray(v) ? (v as Step[]) : [];
};

/** The agent writes its list, whole, for the person it works for now. An empty list is taken away. */
export function keepSteps(ctx: EngineCtx, k: Kept, steps: readonly Step[]): void {
  ensure(ctx.db);
  const at = [k.threadId, k.agentId, k.person] as const;
  if (steps.length === 0) {
    ctx.db.run("DELETE FROM engine_keep WHERE thread_id = ? AND agent_id = ? AND person = ?", ...at);
    return;
  }
  const run = ctx.db.all(
    "SELECT MAX(qseq) AS q FROM engine_thread_queue WHERE thread_id = ? AND agent_id = ? AND state = 'running'",
    k.threadId,
    k.agentId,
  )[0] as Row | undefined;
  ctx.db.run(
    `INSERT INTO engine_keep (thread_id, agent_id, person, steps, qseq, at, told_base) VALUES (?, ?, ?, ?, ?, ?, NULL)
     ON CONFLICT (thread_id, agent_id, person) DO UPDATE SET steps = excluded.steps, qseq = excluded.qseq, at = excluded.at`,
    ...at,
    JSON.stringify(steps),
    Number(run?.["q"] ?? 0),
    ctx.now(),
  );
}

/** engine.steps.keep: only an agent, for itself and the person it works for now. */
export function stepsKeep(ctx: EngineCtx, input: { threadId: string; steps: Step[] }): { open: number } {
  const person = actorOf(ctx);
  if (ctx.principal.kind !== "agent" || person === ctx.principal.id)
    raise(ctx, "permission.no_grant", "Only an agent that works for a person keeps a list of steps.", { reason: "agent_only" });
  // the words of a step can reach the chat's own people (the line that names it), so they never come from another chat. `ctx.thread` is the server's word for where the agent works
  if (ctx.thread !== input.threadId)
    raise(ctx, "permission.no_grant", "Keep the list in the chat you work in now.", { reason: "other_chat" });
  keepSteps(ctx, { threadId: input.threadId, agentId: ctx.principal.id, person }, input.steps);
  return { open: input.steps.filter((s) => s.state === "open").length };
}

/** Stop was pressed: what was open is not gone on with. `agentId` and `person` narrow it to what that Stop reaches. */
export function dropSteps(db: Db, threadId: string, o: { agentId?: string; person?: string; upTo?: number }): void {
  ensure(db);
  db.run(
    "DELETE FROM engine_keep WHERE thread_id = ? AND (? IS NULL OR agent_id = ?) AND (? IS NULL OR person = ?) AND (? IS NULL OR at <= ?)",
    threadId,
    o.agentId ?? null,
    o.agentId ?? null,
    o.person ?? null,
    o.person ?? null,
    o.upTo ?? null,
    o.upTo ?? null,
  );
}

interface Base {
  /** the queue row whose turn read the message */
  row: number;
  at: number;
}
interface Turn {
  row: number;
  state: string;
  model: string;
  tokens: number;
  endedAt: number | null;
  about: string;
  tools: ToolTrace[];
}

/** The person's own messages to this agent, the newest first. */
const basesOf = (db: Db, k: Kept): Base[] =>
  (
    db.all(
      `SELECT COALESCE(q.folded_into, q.qseq) AS row, q.enqueued_at AS at FROM engine_thread_queue q JOIN engine_messages m ON m.id = q.message_id
        WHERE q.thread_id = ? AND q.agent_id = ? AND q.routine = 0 AND q.state <> 'cancelled' AND m.author_kind = 'person' AND m.author_id = ?
          AND (m.id IN (SELECT message_id FROM engine_typed_message) OR m.id IN (SELECT message_id FROM engine_pressed_message))
        ORDER BY q.qseq DESC LIMIT 50`,
      k.threadId,
      k.agentId,
      k.person,
    ) as Row[]
  ).map((r) => ({ row: Number(r["row"]), at: Number(r["at"]) }));

const turnsFrom = (db: Db, k: Kept, from: number): Turn[] =>
  (
    db.all(
      `SELECT COALESCE(t.row_qseq, t.qseq) AS row, t.state, t.model, t.tokens_in + t.tokens_out AS tokens, t.ended_at, q.about, i.info
         FROM engine_turns t
         LEFT JOIN engine_thread_queue q ON q.thread_id = t.thread_id AND q.qseq = COALESCE(t.row_qseq, t.qseq)
         LEFT JOIN engine_turn_info i ON i.turn_id = t.turn_id
        WHERE t.thread_id = ? AND t.agent_id = ? AND t.asker = ? AND COALESCE(t.row_qseq, t.qseq) >= ? ORDER BY t.qseq`,
      k.threadId,
      k.agentId,
      k.person,
      from,
    ) as Row[]
  ).map((r) => ({
    row: Number(r["row"]),
    state: String(r["state"]),
    model: String(r["model"] ?? ""),
    tokens: Number(r["tokens"] ?? 0),
    endedAt: r["ended_at"] == null ? null : Number(r["ended_at"]),
    about: String(r["about"] ?? ""),
    tools: r["info"] == null ? [] : ((JSON.parse(String(r["info"])) as { tools?: ToolTrace[] }).tools ?? []),
  }));

/** Is the list about what the person asked last? It was written since, or their message came in while that work still ran (a question in the middle does not end it, a thank you the next day does). */
function alive(db: Db, k: Kept, keptAt: number, bases: readonly Base[]): boolean {
  for (const [i, b] of bases.entries()) {
    if (keptAt >= b.row) return true;
    const before = db.all(
      "SELECT MAX(ended_at) AS ended FROM engine_turns WHERE thread_id = ? AND agent_id = ? AND asker = ? AND COALESCE(row_qseq, qseq) < ?",
      k.threadId,
      k.agentId,
      k.person,
      b.row,
    )[0] as Row | undefined;
    if (before?.["ended"] == null || b.at >= Number(before["ended"]) || i === bases.length - 1) return false;
  }
  return false;
}

/** What a call did, so the same call again is nothing new. */
const markOf = (t: ToolTrace): string => `${t.name}|${t.mark ?? t.detail ?? ""}`;

/** Rounds in a row, up to the last one, that Vyre started and that did nothing it had not done before. */
function emptyRounds(turns: readonly Turn[]): number {
  const seen = new Set<string>();
  let empty = 0;
  for (const t of turns) {
    let moved = false;
    for (const x of t.tools) {
      if (x.ok !== true || STEPS_TOOL.test(x.name) || seen.has(markOf(x))) continue;
      seen.add(markOf(x));
      moved = true;
    }
    // a round an app or a colleague started does not count, and does not start the count again either
    empty = moved ? 0 : empty + (t.about.startsWith(GOON) ? 1 : 0);
  }
  return empty;
}

export interface Next {
  base: number;
  /** the row of the answer that just ended */
  ended: number;
  step: string;
  empty: number;
  tokens: number;
  calls: number;
  model: string;
  /** the line that says where it is stuck is there already, and nothing was started since */
  told: boolean;
  /** when the person wrote last: a question asked after that is still theirs to answer */
  since: number;
}

/** What is saved says: go on, or null for "leave it". Nothing outside the engine's own tables is asked here. */
export function nextFor(db: Db, k: Kept): Next | null {
  const at = [k.threadId, k.agentId, k.person] as const;
  const kept = db.all("SELECT steps, qseq, told_base FROM engine_keep WHERE thread_id = ? AND agent_id = ? AND person = ?", ...at)[0] as Row | undefined;
  const step = kept ? stepsOf(kept["steps"]).find((s) => s.state === "open")?.text : undefined;
  if (!kept || step === undefined) return null;
  // somebody in this chat works or is about to: it is looked at again when that ends
  if (db.all("SELECT 1 AS x FROM engine_thread_queue WHERE thread_id = ? AND state IN ('queued', 'running', 'stopping', 'paused') LIMIT 1", k.threadId).length > 0) return null;
  if (db.all("SELECT 1 AS x FROM engine_waits WHERE thread_id = ? AND agent_id = ? AND resolution IS NULL LIMIT 1", k.threadId, k.agentId).length > 0) return null;
  const bases = basesOf(db, k);
  const base = bases[0]?.row;
  if (base === undefined || !alive(db, k, Number(kept["qseq"]), bases)) return null;
  const turns = turnsFrom(db, k, base);
  const last = turns.at(-1);
  if (!last || last.state !== "completed") return null;
  if (HANDS_OVER.test(last.tools.filter((t) => t.ok === true && !STEPS_TOOL.test(t.name)).at(-1)?.name ?? "")) return null;
  if (db.all("SELECT 1 AS x FROM engine_thread_queue WHERE thread_id = ? AND about = ? LIMIT 1", k.threadId, GOON + last.row).length > 0) return null;
  const told = Number(kept["told_base"] ?? -1) === base;
  const empty = emptyRounds(turns);
  // said already, and nothing new came since (a helper that ended later and brought something does start it again)
  if (told && empty >= EMPTY_ROUNDS) return null;
  return {
    base,
    ended: last.row,
    step,
    empty,
    told,
    since: bases[0]!.at,
    tokens: turns.reduce((n, t) => n + t.tokens, 0),
    calls: turns.reduce((n, t) => n + t.tools.length, 0),
    model: last.model,
  };
}

interface Said {
  author: { id: string };
  createdAt: number;
  blocks?: Array<{ type: string; state?: string; data?: { offer?: unknown } }>;
}
/** The cards a person answers. Whatever the agent did after it asked, it waits for them. Once they wrote again, in the card or in words, the agent's own list says what is still open. */
const ASKS = new Set(["question", "plan"]);

/** Something outside the engine's own tables that will start this agent by itself, or that a person has to answer first. */
async function waitsForMore(db: Db, now: number, call: Call, k: Kept, since: number): Promise<boolean> {
  if (backgroundOf(k.threadId, k.agentId, k.person, now - JOB_WAIT)) return true;
  if (db.all("SELECT 1 AS x FROM engine_crew_job WHERE lead_thread_id = ? AND ended_at IS NULL LIMIT 1", k.threadId).length > 0) return true;
  if (db.all("SELECT 1 AS x FROM engine_crew_wait WHERE lead_thread_id = ? AND agent_id = ? AND state = 'pending' LIMIT 1", k.threadId, k.agentId).length > 0) return true;
  const [helpers, runs, holds, said] = await Promise.all([
    call("chat.helpers.list", { threadId: k.threadId }, k.person) as Promise<{ helpers: Array<{ status: string }> }>,
    call("runs.list", { scope: "mine", kinds: ["wait"], statuses: ["waiting", "running", "queued"], limit: 200 }, k.person) as Promise<{ runs: Array<{ threadId?: string }> }>,
    call("gate.holds.list", { states: ["held"], limit: 200 }, k.person) as Promise<{ holds: Array<{ id: string; principal: { id: string }; actingFor?: string }> }>,
    call("chat.messages.list", { threadId: k.threadId, limit: 200 }, k.person) as Promise<{ messages: Said[] }>,
  ]);
  if (said.messages.some((m) => m.author.id === k.agentId && m.createdAt >= since && (m.blocks ?? []).some((b) => ASKS.has(b.type) && b.data?.offer !== true && b.state === "waiting"))) return true;
  if (helpers.helpers.some((h) => h.status === "running") || runs.runs.some((r) => r.threadId === k.threadId)) return true;
  for (const h of holds.holds)
    if (h.principal.id === k.agentId && h.actingFor === k.person && (await chatOfHold((cap, i) => call(cap, i as Record<string, unknown>, k.person), h.id)) === k.threadId) return true;
  return false;
}

const named = (step: string): string => inQuotes(step, 140);
const goOnNote = (n: Next): string =>
  (n.empty === 0
    ? `Your answer ended, but a step on your list is still open: ${named(n.step)}. Go on with it now.`
    : `The last round brought nothing new, and this step is still open: ${named(n.step)}. Find out what is in the way and try another sensible way that is allowed. If nothing moves, say in one line where it is stuck and what you need.`) +
  " If it is done, or waits for a person or for something else, say so in your list of steps. If they no longer want it, take it off the list.";
export const stuckLine = (step: string): string => `Stopped before this was done: ${named(step)}. Write to me to go on.`;

export interface KeepOnDeps {
  ctx: EngineCtx;
  engine: Pick<TurnEngine, "wake">;
  call: Call;
  chat: WaitChat;
  postAs?: (agentId: string, post: AgentPost) => Promise<unknown>;
  log?: (msg: string, attrs?: Record<string, unknown>) => void;
}

/** The lines this server is posting right now: a look that comes meanwhile leaves them alone. A new server starts with none, and the line's own id keeps it to one. */
const posting = new WeakMap<object, Set<string>>();

async function once(d: KeepOnDeps, k: Kept, say: () => Promise<void>): Promise<void> {
  const key = JSON.stringify([k.threadId, k.agentId, k.person]);
  const now = posting.get(d.engine) ?? new Set<string>();
  posting.set(d.engine, now);
  if (now.has(key)) return;
  now.add(key);
  try {
    await say();
  } finally {
    now.delete(key); // a line that failed is said at the next look
  }
}

/** Whoever asked can not open the chat any more: nobody else goes on in their place. It is said once and their list goes. */
async function sayShutOut(d: KeepOnDeps, k: Kept): Promise<void> {
  if (nextFor(d.ctx.db, k) !== null && (await d.chat.tellShutOut?.(k.threadId, k.person)))
    dropSteps(d.ctx.db, k.threadId, { agentId: k.agentId, person: k.person });
}

async function postStuck(d: KeepOnDeps, k: Kept, n: Next): Promise<void> {
  if (!d.postAs) return;
  // the same id for the same answer, so a server that stops between the line and its mark says it once
  const clientId = BRIDGE_PREFIX + sha256Hex(`keep-on|${k.threadId}|${k.agentId}|${k.person}|${n.ended}`).slice(0, 24);
  const text = stuckLine(n.step);
  await d.postAs(k.agentId, { actingFor: k.person, threadId: k.threadId, body: "", mentions: [], clientId, blocks: [{ type: "turn_status", v: 1, data: { state: "note", text } }] });
  d.ctx.db.run("UPDATE engine_keep SET told_base = ? WHERE thread_id = ? AND agent_id = ? AND person = ?", n.base, k.threadId, k.agentId, k.person);
}

async function lookAt(d: KeepOnDeps, k: Kept): Promise<boolean> {
  const { db } = d.ctx;
  const first = nextFor(db, k);
  if (first === null) return false;
  const answer = await may(d.chat, { threadId: k.threadId, agentId: k.agentId, personId: k.person });
  if (answer === "no") await once(d, k, () => sayShutOut(d, k));
  if (answer !== "start") return false;
  if (await waitsForMore(db, d.ctx.now(), d.call, k, first.since)) return false;
  const ceiling = await effectiveCeiling({ ...d.ctx, call: (cap, i) => d.call(cap, i as Record<string, unknown>, k.person) }, k.threadId, first.model);
  // read again: a message, a Stop or another look may have come in meanwhile. No await from here to the wake
  const n = nextFor(db, k);
  if (n === null) return false;
  if (n.empty >= EMPTY_ROUNDS || (!ceiling.off && (n.tokens >= ceiling.tokens || n.calls >= ceiling.steps))) {
    if (!n.told) await once(d, k, () => postStuck(d, k, n));
    return false;
  }
  together(d.ctx, () => {
    const row = d.engine.wake(k.threadId, k.agentId, { about: GOON + n.ended, from: k.person, after: [Number(n.ended)] });
    noteForRow(k.threadId, k.agentId, goOnNote(n), k.person, row);
    crutchFired("step-left-open");
    // it moves again: should it get stuck later, that is said again
    if (n.told) db.run("UPDATE engine_keep SET told_base = NULL WHERE thread_id = ? AND agent_id = ? AND person = ?", k.threadId, k.agentId, k.person);
  });
  return true;
}

/** Look at every list of a chat, or of all chats: after an answer ended, after a restart, and now and then for what ended without telling anybody (a hold nobody answered). Returns the chats that go on. */
export async function keepOn(d: KeepOnDeps, threadId?: string): Promise<string[]> {
  const { db } = d.ctx;
  ensure(db);
  ensureExtra(db);
  ensureInfo(db);
  const lists = db.all(
    `SELECT thread_id, agent_id, person FROM engine_keep WHERE (? IS NULL OR thread_id = ?) ORDER BY at`,
    threadId ?? null,
    threadId ?? null,
  ) as Row[];
  const on: string[] = [];
  for (const r of lists) {
    const k: Kept = { threadId: String(r["thread_id"]), agentId: String(r["agent_id"]), person: String(r["person"]) };
    try {
      if (await lookAt(d, k)) on.push(k.threadId);
    } catch (e) {
      // it stays open and is looked at again
      d.log?.("open steps could not be looked at", { threadId: k.threadId, agentId: k.agentId, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return on;
}
