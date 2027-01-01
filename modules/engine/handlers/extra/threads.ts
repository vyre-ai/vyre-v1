// Queue, lease, route preview and engine health (ARCH 6.1, 6.2, 6.5; spec 2.5):
//   engine.lease.acquire/heartbeat/release, engine.queue.list/peek, engine.route.preview, engine.health.
// The lease and queue rows are the same SQL the in-process turn engine uses (projections.sqlLeases, sqlQueue), so a second host sees what the first one holds.
import { LEASE_TTL_MS } from "../../../../agent/src/turn-engine/lease.ts";
import { preview } from "../../../../agent/src/turn-engine/lead.ts";
import type { RouteMention } from "../../../../lib/route.ts";
import { actorOf, ensure, raise, sqlLeases } from "../../projections.ts";
import type { EngineCtx } from "../../projections.ts";
import { ensureExtra } from "./schema.ts";
import { goalWakeOf } from "../goal-line.ts";
import { routineRunOf, routineWordOf } from "../routine-run.ts";
import { num, optStr, rows, str } from "./util.ts";
import { madeInRow, wordOfRow, type Word } from "../../word.ts";

// ---- lease

export function leaseAcquire(
  ctx: EngineCtx,
  input: { threadId: string; holder: string; kind: "turn" | "wait" },
): { acquired: boolean; expiresAt: number } {
  ensureExtra(ctx.db);
  if (input.holder.trim() === "")
    raise(ctx, "validation.bad_input", "Name the holder, like host:<space> or device:<id>.", { field: "holder" });
  const leases = sqlLeases(ctx.db);
  const got = leases.acquire(input.threadId, input.holder, ctx.now());
  if (got) return { acquired: true, expiresAt: got.expiresAt };
  // Someone else holds it: say until when, so the caller can try again then.
  const cur = leases.get(input.threadId, ctx.now());
  return { acquired: false, expiresAt: cur ? cur.expiresAt : ctx.now() + LEASE_TTL_MS };
}

export function leaseHeartbeat(ctx: EngineCtx, input: { threadId: string; holder: string }): { expiresAt: number } {
  ensureExtra(ctx.db);
  const leases = sqlLeases(ctx.db);
  if (!leases.renew(input.threadId, input.holder, ctx.now())) {
    raise(ctx, "validation.precondition_failed", "This holder no longer has the chat. Stop the turn.", {
      threadId: input.threadId,
      holder: input.holder,
    });
  }
  const cur = leases.get(input.threadId, ctx.now());
  return { expiresAt: cur ? cur.expiresAt : ctx.now() + LEASE_TTL_MS };
}

export function leaseRelease(ctx: EngineCtx, input: { threadId: string; holder: string }): { ok: boolean } {
  ensureExtra(ctx.db);
  sqlLeases(ctx.db).release(input.threadId, input.holder);
  return { ok: true };
}

// ---- queue

export function queueList(
  ctx: EngineCtx,
  input: { threadId: string },
): {
  items: Array<{
    qseq: number;
    kind: "message" | "interrupt" | "wake" | "handoff";
    messageId?: string;
    from: string;
    priority: number;
    state: string;
  }>;
} {
  ensureExtra(ctx.db);
  const r = rows(
    ctx,
    "SELECT * FROM engine_thread_queue WHERE thread_id = ? AND state IN ('queued', 'running') ORDER BY priority DESC, qseq ASC",
    input.threadId,
  );
  return {
    items: r.map((x) => {
      const messageId = optStr(x["message_id"]);
      return {
        qseq: num(x["qseq"]),
        kind: str(x["kind"]) as "message" | "interrupt" | "wake" | "handoff",
        ...(messageId === undefined ? {} : { messageId }),
        from: str(x["from_principal"]),
        priority: num(x["priority"]),
        state: str(x["state"]),
      };
    }),
  };
}

/** The steering check between tool calls: messages that arrived while a turn runs and may be injected at the next step, oldest first. */
export function queuePeek(ctx: EngineCtx, input: { threadId: string }): { messages: string[] } {
  ensureExtra(ctx.db);
  const r = rows(
    ctx,
    "SELECT message_id FROM engine_thread_queue WHERE thread_id = ? AND state = 'queued' AND steer = 1 AND kind = 'message' AND message_id IS NOT NULL ORDER BY qseq ASC",
    input.threadId,
  );
  return { messages: r.map((x) => str(x["message_id"])) };
}

/** This message is that person's own: typed, or an answer they pressed. */
const answered = (ctx: EngineCtx, id: string | undefined, person: string): boolean =>
  id !== undefined &&
  rows(
    ctx,
    `SELECT 1 AS x FROM engine_messages WHERE id = ? AND thread_id = ? AND author_kind = 'person' AND author_id = ?
     AND (id IN (SELECT message_id FROM engine_typed_message) OR id IN (SELECT message_id FROM engine_pressed_message))`,
    id,
    ctx.thread,
    person,
  ).length > 0;

/** The person whose own word the routine is that started this turn, as it stands now (routineWordOf). Nobody, when anything else was read into the turn with it. */
async function routineWord(ctx: EngineCtx, thread: string, qseq: number): Promise<Word | undefined> {
  const runId = routineRunOf(ctx, thread, qseq);
  if (runId === undefined || rows(ctx, "SELECT 1 AS x FROM engine_thread_queue WHERE thread_id = ? AND folded_into = ? AND state = 'consumed' LIMIT 1", thread, qseq).length > 0) return undefined;
  const run = rows(ctx, "SELECT t.owner, r.routine_id FROM engine_routine_turns t JOIN engine_routine_runs r ON r.run_id = t.run_id WHERE t.run_id = ?", runId)[0];
  if (!run || str(run["owner"]) !== ctx.actingFor) return undefined;
  return await routineWordOf((cap, input) => ctx.call(cap, input), str(run["routine_id"]), ctx.actingFor);
}

/**
 * Was the call made in a turn this person's message started? The tool layer stamps each call with what started its turn. A call of a turn that was stopped can still be on its way when the person's next message runs: it was not
 * made in that one. A call without the stamp says nothing.
 */
const madeIn = (turn: EngineCtx["turn"], person: string): boolean =>
  turn === undefined || (turn.kind !== "wake" && turn.kind !== "handoff" && (turn.authorId === undefined || turn.authorId === person));

/**
 * Who asked for the turn that is making this call (engine.turn.asked_by): the running turn of the calling agent in the calling chat, read from the queue and the message mirror the turn engine writes.
 * System use only: a module's own nested call, never a call from outside, and the answer never depends on anything the agent sent. `askedBy` is set only when the turn is not a routine and a person's own
 * message started it (kind message or interrupt, authored by that person) or was added while it ran (steering, consumed after it began). An agent's message, a Job line, a wake, a hand-off and a
 * watcher's turn never count. No running turn for this agent in this chat answers "none": nobody asked.
 * `goalWake`: the goal wake-up (`<wakeId>:<attempt>`) the agent had last begun in this chat, "" when none.
 * `routineBy`: a routine's turn, and that routine is this person's own word as it stands (routineWord below).
 * `beganBy`: whoever began the work this turn belongs to, however many hops ago: they typed it, or pressed it where nothing from outside had come in, or it goes on with work of theirs (a helper's report, a long command that ended, a step they answered, a try
 * after a stop; word.ts). Nobody when anything read in this turn goes back to somebody else, or to nobody. It says whose work this is, never that they asked for a particular act.
 * `answeredBy`: nobody asked, but the turn is a person's own answer (an option they pressed). That alone is not their order; it only says that a question may be put in front of that person.
 * `lookBy`: like `beganBy` and `routineBy`, but words from outside may have had a hand in it: a bare yes or a pressed answer after them, or a routine that something from outside starts. Each serious step is looked at first.
 */
export async function turnAskedBy(
  ctx: EngineCtx,
  _input: Record<string, never>,
): Promise<{
  kind: "message" | "interrupt" | "wake" | "handoff" | "none";
  routine: boolean;
  askedBy?: { person: string; messageIds: string[]; at: number };
  answeredBy?: string;
  routineBy?: string;
  beganBy?: string;
  lookBy?: string;
  goalWake?: string;
}> {
  ensure(ctx.db);
  ensureExtra(ctx.db);
  if ((ctx.depth ?? 0) < 1 || ctx.forwarded === true)
    raise(ctx, "permission.role_lacks_permission", "Only the server asks this.", { reason: "system_only" });
  if (ctx.principal.kind !== "agent" || !ctx.thread) return { kind: "none", routine: false };
  const run = rows(
    ctx,
    "SELECT * FROM engine_thread_queue WHERE thread_id = ? AND agent_id = ? AND state IN ('running', 'stopping') ORDER BY qseq DESC LIMIT 1",
    ctx.thread,
    ctx.principal.id,
  )[0];
  if (!run) return { kind: "none", routine: false };
  // the goal wake-up this agent has begun here, "" when none: a report answers that one and not one that still waits in line (modules/goals)
  const goalWake = goalWakeOf(ctx.db, ctx.thread, ctx.principal.id) ?? "";
  const kind = str(run["kind"]) as "message" | "interrupt" | "wake" | "handoff",
    routine = Number(run["routine"]) === 1;
  const began = routine || !madeInRow(run, ctx.turn) ? undefined : wordOfRow(ctx.db, ctx.thread, num(run["qseq"]));
  const beganBy = began === undefined || began.person !== ctx.actingFor ? {} : began.look ? { lookBy: began.person } : { beganBy: began.person };
  if (routine) {
    const by = await routineWord(ctx, ctx.thread, num(run["qseq"]));
    return { kind, routine, goalWake, ...(by === undefined ? {} : by.look ? { lookBy: by.person } : { routineBy: by.person }) };
  }
  if (kind !== "message" && kind !== "interrupt") return { kind, routine, goalWake, ...beganBy };
  // the row that started the turn, then the person's steering messages that were taken into it afterwards
  const together = rows(
    ctx,
    "SELECT message_id FROM engine_thread_queue WHERE thread_id = ? AND folded_into = ? AND state = 'consumed' AND qseq < ? ORDER BY qseq ASC",
    ctx.thread,
    num(run["qseq"]),
    num(run["qseq"]),
  ).map((r) => optStr(r["message_id"]));
  const ids = [
    optStr(run["message_id"]),
    // the messages that waited with it and are read in the same turn
    ...together,
    ...rows(
      ctx,
      "SELECT message_id FROM engine_thread_queue WHERE thread_id = ? AND agent_id = ? AND state = 'consumed' AND steer = 1 AND kind = 'message' AND folded_into = ? AND qseq > ? AND message_id IS NOT NULL ORDER BY qseq ASC",
      ctx.thread,
      ctx.principal.id,
      num(run["qseq"]),
      num(run["qseq"]),
    ).map((r) => optStr(r["message_id"])),
  ];
  const mine: Array<{ id: string; at: number }> = [];
  let person: string | undefined;
  for (const id of ids) {
    if (!id) continue;
    const m = rows(
      ctx,
      "SELECT author_kind, author_id, at FROM engine_messages WHERE id = ? AND thread_id = ?",
      id,
      ctx.thread,
    )[0];
    if (!m || str(m["author_kind"]) !== "person") continue;
    // typed by the person themselves (the flag the Gate trusts); a poke, a helper's restart line or any line posted in their name is not
    if (rows(ctx, "SELECT 1 AS x FROM engine_typed_message WHERE message_id = ?", id).length === 0) continue;
    if (person !== undefined && person !== str(m["author_id"])) continue;
    person = str(m["author_id"]);
    mine.push({ id, at: num(m["at"]) });
  }
  // the message that started the turn must itself be a person's: a turn an agent's message started is not asked for, whoever speaks for whom
  const first = ids[0] ? mine.find((m) => m.id === ids[0]) : undefined;
  // one that the person did not type themselves is read in this turn too: then the turn as a whole is not what they asked for
  if (!first || person === undefined || !madeIn(ctx.turn, person) || str(run["from_principal"]) !== person || together.some((id) => !mine.some((m) => m.id === id))) {
    const by = str(run["from_principal"]);
    return { kind, routine, goalWake, ...beganBy, ...([ids[0], ...together].every((id) => answered(ctx, id, by)) ? { answeredBy: by } : {}) };
  }
  return {
    kind,
    routine,
    goalWake,
    ...beganBy,
    askedBy: { person, messageIds: mine.map((m) => m.id), at: Math.max(...mine.map((m) => m.at)) },
  };
}

/**
 * The words the person typed to start the agent's running turn in this chat, for the read gate (host/src/seams/agent-read.ts): mailed passwords are shown only in a turn that asked for one. Nothing
 * comes back for a turn they did not start themselves (engine.turn.asked_by), nothing once anything was steered into it, and never an answer on a card, whose question the agent wrote.
 */
export async function askedWords(ctx: EngineCtx, i: { threadId: string; agentId: string; person: string; turn?: EngineCtx["turn"] }): Promise<{ words: string[] }> {
  const asked = await turnAskedBy({ ...ctx, principal: { kind: "agent", id: i.agentId }, actingFor: i.person, thread: i.threadId, turn: i.turn, depth: 1, forwarded: false } as EngineCtx, {});
  if (asked.askedBy?.person !== i.person) return { words: [] };
  const run = rows(ctx, "SELECT qseq FROM engine_thread_queue WHERE thread_id = ? AND agent_id = ? AND state IN ('running', 'stopping') ORDER BY qseq DESC LIMIT 1", i.threadId, i.agentId)[0];
  if (!run || rows(ctx, "SELECT 1 AS x FROM engine_thread_queue WHERE thread_id = ? AND agent_id = ? AND folded_into = ? AND qseq > ? AND state = 'consumed' LIMIT 1", i.threadId, i.agentId, num(run["qseq"]), num(run["qseq"])).length > 0) return { words: [] };
  return { words: asked.askedBy.messageIds.flatMap((id) => rows(ctx, "SELECT body FROM engine_messages WHERE id = ? AND thread_id = ? AND id NOT IN (SELECT message_id FROM engine_typed_message WHERE card = 1)", id, i.threadId).map((m) => str(m["body"]))) };
}

/** What the person said that this agent's running turn goes back to: their message and the two before it, or the goal, task or routine they set up. For the check before a serious step (gate.check), as that person. */
export async function turnRootWords(ctx: EngineCtx, i: { threadId: string; agentId: string }): Promise<{ words: { id: string; body: string }[] }> {
  ensure(ctx.db);
  const run = rows(
    ctx,
    "SELECT qseq, routine FROM engine_thread_queue WHERE thread_id = ? AND agent_id = ? AND state IN ('running', 'stopping') ORDER BY qseq DESC LIMIT 1",
    i.threadId,
    i.agentId,
  )[0];
  const person = ctx.principal.kind === "person" ? ctx.principal.id : undefined;
  if (!run || person === undefined) return { words: [] };
  const qseq = num(run["qseq"]);
  const root = Number(run["routine"]) === 1 ? routineOf(ctx, i.threadId, qseq) : wordOfRow(ctx.db, i.threadId, qseq);
  if (root?.person !== person) return { words: [] };
  const said = rows(
    ctx,
    `SELECT m.id, m.body FROM engine_messages m JOIN engine_messages r ON r.id = ? AND r.thread_id = m.thread_id AND r.author_id = ? AND m.thread_seq <= r.thread_seq
     WHERE m.author_kind = 'person' AND m.author_id = r.author_id AND (m.id = r.id OR m.id IN (SELECT message_id FROM engine_typed_message)) ORDER BY m.thread_seq DESC LIMIT 3`,
    root.root,
    person,
  );
  if (said.length > 0) return { words: said.reverse().map((m) => ({ id: str(m["id"]), body: str(m["body"]) })) };
  const setUp = await setUpWords(ctx, root.root, i.agentId);
  return { words: setUp === undefined ? [] : [{ id: root.root, body: setUp }] };
}
/** The same, and which of these messages the asking person typed or pressed themselves: a job can post in their name too, with a stranger's words in it. */
export async function rootAndTyped(ctx: EngineCtx, i: { threadId: string; agentId: string; messageIds?: string[] }): Promise<{ words: { id: string; body: string }[]; typed: string[] }> {
  const { words } = await turnRootWords(ctx, i);
  const typed = rows(
    ctx,
    `SELECT id FROM engine_messages WHERE id IN (SELECT value FROM json_each(?)) AND author_kind = 'person' AND author_id = ?
     AND (id IN (SELECT message_id FROM engine_typed_message) OR id IN (SELECT message_id FROM engine_pressed_message))`,
    JSON.stringify(i.messageIds ?? []),
    ctx.principal.id,
  );
  return { words, typed: typed.map((m) => str(m["id"])) };
}
function routineOf(ctx: EngineCtx, thread: string, qseq: number): Word | undefined {
  const runId = routineRunOf(ctx, thread, qseq);
  const run = runId === undefined ? undefined : rows(ctx, "SELECT t.owner, r.routine_id FROM engine_routine_turns t JOIN engine_routine_runs r ON r.run_id = t.run_id WHERE t.run_id = ?", runId)[0];
  return run && { person: str(run["owner"]), root: str(run["routine_id"]) };
}
async function setUpWords(ctx: EngineCtx, id: string, agentId: string): Promise<string | undefined> {
  type Told = Record<string, unknown>;
  const told = (o: Told | undefined, keys: readonly string[]): string | undefined => o && keys.flatMap((k) => (typeof o[k] === "string" && o[k] !== "" ? [o[k] as string] : Array.isArray(o[k]) ? [JSON.stringify(o[k])] : [])).join("\n");
  if (id.startsWith("gol_")) {
    const g = ((await ctx.call("goals.get", { goalId: id })) as { goal?: Told }).goal;
    return told(g && { ...g, finish: (g["finish"] as { line?: string } | undefined)?.line }, ["title", "outcome", "finish", "plan"]);
  }
  if (id.startsWith("tsk_")) return told(((await ctx.call("tasks.get", { taskId: id })) as { task?: Told }).task, ["title", "summary", "why", "doneWhen"]);
  if (id.startsWith("run_")) return ((await ctx.call("host.hook.call.automations.step_words" as never, { input: { root: id } } as never)) as { text?: string }).text;
  if (id.startsWith("rtn_"))
    return told(((await ctx.call("agents.routines.list", { agentId })) as { routines?: Told[] }).routines?.find((r) => r["routineId"] === id), ["title", "prompt"]);
  return undefined;
}

// ---- route preview

interface ThreadOut {
  thread: {
    kind?: string;
    scopeType?: string;
    members?: Array<{ kind?: string; id: string }>;
    agents: Array<{ agentId: string; mode: "lead" | "listen"; name?: string }>;
  };
}

/** The composer line, from the same route() the server uses to enqueue. A draft is a person's message. */
export async function routePreview(
  ctx: EngineCtx,
  input: { threadId: string; mentions?: RouteMention[]; text?: string },
): Promise<{ responders: string[]; line: string }> {
  let out: ThreadOut;
  try {
    out = (await ctx.call("threads.get", { threadId: input.threadId })) as ThreadOut;
  } catch {
    raise(ctx, "validation.not_found", "There is no such conversation.", { threadId: input.threadId });
  }
  const agents = out.thread.agents.map((a) => ({
    id: a.agentId,
    mode: a.mode,
    ...(a.name === undefined ? {} : { name: a.name }),
  }));
  const people = out.thread.members?.filter((x) => (x.kind ?? "person") === "person").map((x) => x.id);
  const res = preview(
    agents,
    { kind: "person", id: actorOf(ctx) },
    input.mentions ?? [],
    0,
    {},
    {
      ...(out.thread.kind ? { kind: out.thread.kind } : {}),
      ...(["task", "note", "goal"].includes(out.thread.scopeType ?? "") ? { personal: true } : {}),
      ...(people ? { people } : {}),
    },
    input.text,
  );
  if (res.reason === "person_addressed") {
    const lead = agents.find((a) => a.mode === "lead");
    return {
      responders: [],
      line: `Goes to the person you named; no agent will reply${lead?.name ? `. Ask ${lead.name} too` : ""}`,
    };
  }
  return { responders: res.responders, line: res.line === "" ? "No agent will reply. @mention one" : res.line };
}

// ---- health

/** A queued turn older than this means the worker is behind; older than DOWN_MS means it is not running. */
export const DEGRADED_MS = 60_000;
export const DOWN_MS = 300_000;

export function engineHealth(
  ctx: EngineCtx,
  _input: Record<string, never>,
): { state: "healthy" | "degraded" | "down"; detail?: string; latencyMs?: number; oldestQueuedMs: number } {
  ensureExtra(ctx.db);
  const now = ctx.now();
  const oldest = rows(ctx, "SELECT MIN(enqueued_at) AS at FROM engine_thread_queue WHERE state = 'queued'")[0]?.["at"];
  const oldestQueuedMs = oldest === null || oldest === undefined ? 0 : Math.max(0, now - num(oldest));
  // A turn marked running whose lease is gone belongs to a dead worker; recover() on its thread requeues it.
  const orphans = num(
    rows(
      ctx,
      `SELECT COUNT(*) AS n FROM engine_thread_queue q WHERE q.state = 'running'
       AND NOT EXISTS (SELECT 1 FROM engine_thread_lease l WHERE l.thread_id = q.thread_id AND l.expires_at > ?)`,
      now,
    )[0]?.["n"],
  );
  if (oldestQueuedMs >= DOWN_MS)
    return {
      state: "down",
      detail: `The oldest waiting turn has waited ${Math.round(oldestQueuedMs / 1000)} seconds.`,
      oldestQueuedMs,
    };
  if (oldestQueuedMs >= DEGRADED_MS)
    return {
      state: "degraded",
      detail: `The oldest waiting turn has waited ${Math.round(oldestQueuedMs / 1000)} seconds.`,
      oldestQueuedMs,
    };
  if (orphans > 0)
    return {
      state: "degraded",
      detail: `${orphans} running ${orphans === 1 ? "turn has" : "turns have"} no worker.`,
      oldestQueuedMs,
    };
  return { state: "healthy", oldestQueuedMs };
}
