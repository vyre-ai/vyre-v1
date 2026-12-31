// The turn worker's system capabilities and the turn reads (spec 4.14; ARCH 6.1, 6.2, 6.7):
//   engine.turn.enqueue/start/append/wait/finish/fallback, engine.turn.get, engine.turns.list, engine.turn.retry.
// The worker in @vyre/agent calls these through invoke, so every turn event has an owning capability and a trace id. Each turn is one engine_turns row;
// queue rows stay in engine_thread_queue (shared with the in-process engine). A write that repeats (same queue row, same outcome) answers with the first result.
import { goalWakeOf } from "../goal-line.ts";
import { aboutAgain } from "../../../../agent/src/turn-engine/home-turn.ts";
import { HELLO } from "../../../../agent/src/turn-engine/hello.ts";
import { nodeOfTurn, setTurnStop, stopOfTurn, whereOfTurn } from "../../node-turns.ts";
import { REFUSAL_WORDS, egressOfTurn } from "../../egress-log.ts";
import { engines } from "../../engine-install.ts";
import { PRIORITY_INTERRUPT } from "../../../../agent/src/turn-engine/queue.ts";
import { actorOf, engineIfBound, foldedDone, mintId, raise, sqlQueue } from "../../projections.ts";
import { open } from "../control.ts";
import type { EngineCtx } from "../../projections.ts";
import { blockedBy, readPolicy } from "./config.ts";
import { ensureExtra } from "./schema.ts";
import { ensureInfo, saveTurnInfo } from "./reply-info.ts";
import type { TurnInfo } from "../../../../agent/src/turn-engine/types.ts";
import { num, optStr, pageOf, rows, str, turnOf } from "./util.ts";
import { stepsFor } from "./turn-steps.ts";
import { isInChat } from "../../../../lib/in-chat.ts";
import { isSystemCall } from "../../../../lib/trust.ts";
import type { ErrShape, Row, TurnOut, TurnState } from "./util.ts";
import { safeReason } from "../../../../lib/engine-said.ts";
import { stepClass, stepWords } from "../../../../lib/plain-words.ts";
import { SIGN_IN_CODES, clearStuck, raiseStuck } from "./stuck.ts";
import type { Stuck } from "./stuck.ts";

type Kind = "message" | "interrupt" | "wake" | "handoff";
/** A completed turn this long raises agent.task_finished (a long agent task, the "it finished" notification). */
export const LONG_TASK_MS = 60_000;
const DEFAULT_SAMPLE_PERCENT = 5;

/** The server a turn ran on, when its chat was pinned to one, and every place it ran, in order (node-turns.ts). */
function withNode(ctx: EngineCtx, r: Row): Row {
  const node = nodeOfTurn(ctx.db, str(r["turn_id"]));
  const ran = whereOfTurn(ctx.db, str(r["turn_id"])).map((w) => ({
    kind: w.kind,
    name: w.name,
    ...(w.note ? { note: w.note } : {}),
  }));
  const stopped = stopOfTurn(ctx.db, str(r["turn_id"]));
  return {
    ...r,
    ...(stopped ? { stopped_by: stopped } : {}),
    ...(node === undefined || node.startsWith("device:") ? {} : { node_id: node }),
    ...(ran.length > 0 ? { ran_on: ran } : {}),
  };
}

export function loadTurn(ctx: EngineCtx, turnId: string): Row {
  ensureExtra(ctx.db);
  const r = rows(ctx, "SELECT * FROM engine_turns WHERE turn_id = ?", turnId)[0];
  if (!r) raise(ctx, "validation.not_found", "There is no such turn.", { turnId });
  return withNode(ctx, r);
}

const loadTurnIfAny = (ctx: EngineCtx, turnId: string): Row | undefined =>
  rows(ctx, "SELECT turn_id FROM engine_turns WHERE turn_id = ?", turnId)[0] ? loadTurn(ctx, turnId) : undefined;
const rowOf = (ctx: EngineCtx, threadId: string, qseq: number): Row | undefined =>
  rows(ctx, "SELECT * FROM engine_thread_queue WHERE thread_id = ? AND qseq = ?", threadId, qseq)[0];

const stoppedWhileHeld = (ctx: EngineCtx, turnId: string): boolean =>
  rows(
    ctx,
    "SELECT 1 FROM engine_thread_queue WHERE turn_id = ? AND held_until IS NOT NULL AND state = 'cancelled'",
    turnId,
  ).length > 0;

const isOpen = (state: string): boolean => state === "running" || state === "waiting" || state === "queued";

// ---- enqueue

export function turnEnqueue(
  ctx: EngineCtx,
  input: { threadId: string; agentId: string; kind: Kind; messageId?: string; priority?: number; from: string },
): { qseq: number } {
  ensureExtra(ctx.db);
  if (input.priority !== undefined && !Number.isInteger(input.priority))
    raise(ctx, "validation.bad_input", "Priority must be a whole number.", { field: "priority" });
  // The same message for the same agent and kind is queued once: a retried call returns the row it made.
  if (input.messageId !== undefined) {
    const dup = rows(
      ctx,
      "SELECT qseq FROM engine_thread_queue WHERE thread_id = ? AND agent_id = ? AND kind = ? AND message_id = ? AND state IN ('queued', 'running') ORDER BY qseq DESC LIMIT 1",
      input.threadId,
      input.agentId,
      input.kind,
      input.messageId,
    )[0];
    if (dup) return { qseq: num(dup["qseq"]) };
  }
  const item = sqlQueue(ctx.db, () => ctx.now()).enqueue({
    threadId: input.threadId,
    kind: input.kind,
    messageId: input.messageId ?? null,
    agentId: input.agentId,
    from: input.from,
    priority: input.priority ?? (input.kind === "interrupt" ? PRIORITY_INTERRUPT : 0),
    enqueuedAt: ctx.now(),
    routine: false,
    steer: false,
  });
  ctx.emit("turn.queued", input.threadId, {
    threadId: input.threadId,
    agentId: input.agentId,
    kind: input.kind,
    qseq: item.qseq,
    ...(input.messageId === undefined ? {} : { messageId: input.messageId }),
  });
  return { qseq: item.qseq };
}

// ---- start

export function turnStart(
  ctx: EngineCtx,
  input: {
    threadId: string;
    agentId: string;
    qseq: number;
    placement: "host" | "device";
    nodeId?: string;
    accountRef?: string;
    engine: string;
    model: string;
  },
): { turn: TurnOut } {
  ensureExtra(ctx.db);
  const q = rows(
    ctx,
    "SELECT * FROM engine_thread_queue WHERE thread_id = ? AND qseq = ?",
    input.threadId,
    input.qseq,
  )[0];
  if (!q)
    raise(ctx, "validation.not_found", "There is no such queued turn.", { threadId: input.threadId, qseq: input.qseq });
  if (str(q["agent_id"]) !== input.agentId)
    raise(ctx, "validation.bad_input", "That queue row belongs to another agent.", { qseq: input.qseq });
  const existing = rows(
    ctx,
    "SELECT * FROM engine_turns WHERE thread_id = ? AND COALESCE(row_qseq, qseq) = ? ORDER BY started_at DESC LIMIT 1",
    input.threadId,
    input.qseq,
  )[0];
  // A retry made a queued turn row already; starting it promotes that row. Any other existing row means the turn already started.
  if (existing && str(existing["state"]) !== "queued") return { turn: turnOf(existing) };
  if (str(q["state"]) !== "queued" && str(q["state"]) !== "running")
    raise(ctx, "validation.precondition_failed", "That turn was cancelled or has finished.", {
      qseq: input.qseq,
      state: str(q["state"]),
    });
  const now = ctx.now();
  let turnId: string;
  if (existing) {
    turnId = str(existing["turn_id"]);
    ctx.db.run(
      "UPDATE engine_turns SET state = 'running', placement = ?, account_ref = ?, engine = ?, model = ?, started_at = ? WHERE turn_id = ?",
      input.placement,
      input.accountRef ?? null,
      input.engine,
      input.model,
      now,
      turnId,
    );
  } else {
    turnId = mintId("trn", now);
    ctx.db.run(
      `INSERT INTO engine_turns (turn_id, thread_id, agent_id, asker, account_ref, engine, model, placement, state, trace_id, run_id, qseq, started_at, ended_at, tokens_in, tokens_out, cost_micros, error, retry_of, row_qseq)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, NULL, ?, ?, NULL, 0, 0, 0, NULL, NULL, ?)`,
      turnId,
      input.threadId,
      input.agentId,
      actorOf(ctx),
      input.accountRef ?? null,
      input.engine,
      input.model,
      input.placement,
      ctx.trace.traceId,
      input.qseq,
      now,
      input.qseq,
    );
  }
  ctx.db.run(
    "UPDATE engine_thread_queue SET state = 'running' WHERE thread_id = ? AND qseq = ?",
    input.threadId,
    input.qseq,
  );
  // The lease records which turn it is held for (the holder is whoever took it; this only fills the turn).
  ctx.db.run(
    "UPDATE engine_thread_lease SET turn_id = ? WHERE thread_id = ? AND expires_at > ? AND turn_id IS NULL",
    turnId,
    input.threadId,
    now,
  );
  ctx.emit("turn.started", input.threadId, {
    turnId,
    threadId: input.threadId,
    agentId: input.agentId,
    placement: input.placement,
    engine: input.engine,
    model: input.model,
    ...(input.nodeId === undefined ? {} : { nodeId: input.nodeId }),
    ...(input.accountRef === undefined ? {} : { accountRef: input.accountRef }),
  });
  return { turn: turnOf(loadTurn(ctx, turnId)) };
}

// ---- append, wait

export function turnAppend(
  ctx: EngineCtx,
  input: { turnId: string; kind: "text" | "thinking" | "tool_call" | "tool_result" | "block"; data: unknown },
): { idx: number } {
  const t = loadTurn(ctx, input.turnId);
  if (!isOpen(str(t["state"])))
    raise(ctx, "validation.precondition_failed", "This turn has ended.", {
      turnId: input.turnId,
      state: str(t["state"]),
    });
  const idx = num(
    rows(ctx, "SELECT COALESCE(MAX(idx), -1) + 1 AS n FROM engine_turn_blocks WHERE turn_id = ?", input.turnId)[0]?.[
      "n"
    ],
  );
  ctx.db.run(
    "INSERT INTO engine_turn_blocks (turn_id, idx, kind, data, at) VALUES (?, ?, ?, ?, ?)",
    input.turnId,
    idx,
    input.kind,
    JSON.stringify(input.data ?? null),
    ctx.now(),
  );
  ctx.emit("turn.block", str(t["thread_id"]), {
    turnId: input.turnId,
    threadId: str(t["thread_id"]),
    idx,
    kind: input.kind,
  });
  return { idx };
}

export function turnWait(
  ctx: EngineCtx,
  input: { turnId: string; taskId?: string; blockId?: string; runId?: string; until?: number },
): { ok: boolean } {
  const t = loadTurn(ctx, input.turnId);
  if (
    input.taskId === undefined &&
    input.blockId === undefined &&
    input.runId === undefined &&
    input.until === undefined
  ) {
    raise(ctx, "validation.bad_input", "Say what the turn waits for: a task, an answer, a run or a time.", {
      turnId: input.turnId,
    });
  }
  const state = str(t["state"]);
  if (state !== "running" && state !== "waiting")
    raise(ctx, "validation.precondition_failed", "Only a running turn can wait.", { turnId: input.turnId, state });
  ctx.db.run(
    "INSERT OR REPLACE INTO engine_turn_parks (turn_id, task_id, block_id, run_id, until_at, at) VALUES (?, ?, ?, ?, ?, ?)",
    input.turnId,
    input.taskId ?? null,
    input.blockId ?? null,
    input.runId ?? null,
    input.until ?? null,
    ctx.now(),
  );
  ctx.db.run("UPDATE engine_turns SET state = 'waiting' WHERE turn_id = ?", input.turnId);
  ctx.emit("turn.waiting", str(t["thread_id"]), {
    turnId: input.turnId,
    threadId: str(t["thread_id"]),
    ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
    ...(input.blockId === undefined ? {} : { blockId: input.blockId }),
    ...(input.runId === undefined ? {} : { runId: input.runId }),
  });
  return { ok: true };
}

// ---- finish

/** A sign-in failure puts the agent's one card in Needs you and says so on the log. */
async function blocked(ctx: EngineCtx, t: Stuck, error: ErrShape): Promise<void> {
  if (!SIGN_IN_CODES.has(error.code)) return;
  const taskId = await raiseStuck(ctx, t, error);
  if (taskId !== undefined)
    ctx.emit("agent.blocked", t.threadId, {
      agentId: t.agentId,
      threadId: t.threadId,
      turnId: t.turnId,
      taskId,
      what: error.message,
    });
}

/** Stable share of turns for review sampling: the same turn always lands on the same side of the percentage. */
function bucketOf(turnId: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < turnId.length; i++) h = Math.imul(h ^ turnId.charCodeAt(i), 0x01000193) >>> 0;
  return h % 100;
}

async function samplePercent(ctx: EngineCtx): Promise<number> {
  try {
    const out = (await ctx.call("settings.get", { key: "engine.review_sampling" })) as {
      row?: { value?: { percent?: unknown } };
    };
    const p = out.row?.value?.percent;
    return typeof p === "number" && p >= 0 && p <= 100 ? p : DEFAULT_SAMPLE_PERCENT;
  } catch {
    return DEFAULT_SAMPLE_PERCENT;
  }
}

export async function turnFinish(
  ctx: EngineCtx,
  input: {
    turnId: string;
    outcome: "completed" | "failed" | "cancelled";
    error?: ErrShape;
    tokensIn?: number;
    tokensOut?: number;
    costMicros?: number;
  },
): Promise<{ turn: TurnOut }> {
  // made safe once, before it is saved, told or put on a card (said.ts)
  const error = input.error && { ...input.error, message: safeReason(input.error.code, input.error.message) };
  const t = loadTurn(ctx, input.turnId);
  const state = str(t["state"]);
  if (!isOpen(state)) {
    if (state === input.outcome) return { turn: turnOf(t) };
    raise(ctx, "validation.precondition_failed", `This turn already ${state}.`, { turnId: input.turnId, state });
  }
  for (const [field, v] of [
    ["tokensIn", input.tokensIn],
    ["tokensOut", input.tokensOut],
    ["costMicros", input.costMicros],
  ] as const) {
    if (v !== undefined && (!Number.isInteger(v) || v < 0))
      raise(ctx, "validation.bad_input", `${field} must be a whole number, zero or more.`, { field });
  }
  const now = ctx.now();
  const used = rows(
    ctx,
    "SELECT tokens_in, tokens_out, cost_micros FROM engine_usage WHERE turn_id = ?",
    input.turnId,
  )[0];
  const tokensIn = input.tokensIn ?? (used ? num(used["tokens_in"]) : num(t["tokens_in"]));
  const tokensOut = input.tokensOut ?? (used ? num(used["tokens_out"]) : num(t["tokens_out"]));
  const costMicros = input.costMicros ?? (used ? num(used["cost_micros"]) : num(t["cost_micros"]));
  ctx.db.run(
    "UPDATE engine_turns SET state = ?, ended_at = ?, tokens_in = ?, tokens_out = ?, cost_micros = ?, error = ? WHERE turn_id = ?",
    input.outcome,
    now,
    tokensIn,
    tokensOut,
    costMicros,
    error === undefined ? null : JSON.stringify(error),
    input.turnId,
  );
  ctx.db.run("DELETE FROM engine_turn_parks WHERE turn_id = ?", input.turnId);
  ctx.db.run(
    "UPDATE engine_thread_queue SET state = ? WHERE thread_id = ? AND qseq = ?",
    input.outcome === "cancelled" ? "cancelled" : "done",
    str(t["thread_id"]),
    num(t["qseq"]),
  );
  if (input.outcome !== "cancelled") foldedDone(ctx.db, str(t["thread_id"]), num(t["qseq"]), now);
  // Release the lease this turn held, so the next turn of the thread is not kept waiting for the 20 second expiry. Agents asked together run together (one turn per agent), so the lease stays while
  // another turn of the thread still runs: the row of this turn is already closed above.
  ctx.db.run(
    "DELETE FROM engine_thread_lease WHERE thread_id = ? AND NOT EXISTS (SELECT 1 FROM engine_thread_queue WHERE thread_id = ? AND state IN ('running', 'stopping'))",
    str(t["thread_id"]),
    str(t["thread_id"]),
  );

  const threadId = str(t["thread_id"]),
    agentId = str(t["agent_id"]);
  const goalWake = goalWakeOf(ctx.db, threadId, agentId, num(t["qseq"]));
  const wakeOf = goalWake === undefined ? {} : { goalWake };
  if (input.outcome === "completed") {
    ctx.emit("turn.completed", threadId, { turnId: input.turnId, threadId, agentId, tokensIn, tokensOut, costMicros, ...wakeOf });
    const durationMs = now - num(t["started_at"]);
    if (durationMs >= LONG_TASK_MS)
      ctx.emit("agent.task_finished", threadId, { agentId, threadId, turnId: input.turnId, durationMs });
    if (bucketOf(input.turnId) < (await samplePercent(ctx))) {
      ctx.db.run(
        "INSERT OR IGNORE INTO engine_review (turn_id, thread_id, agent_id, sampled_at, state) VALUES (?, ?, ?, ?, 'waiting')",
        input.turnId,
        threadId,
        agentId,
        now,
      );
    }
  } else if (input.outcome === "failed") {
    ctx.emit("turn.failed", threadId, {
      turnId: input.turnId,
      threadId,
      agentId,
      code: error?.code ?? "unknown",
      message: error?.message ?? "The turn failed.",
      ...wakeOf,
    });
    if (error !== undefined) await blocked(ctx, { turnId: input.turnId, threadId, agentId, asker: str(t["asker"]) }, error);
  } else {
    ctx.emit("turn.cancelled", threadId, { turnId: input.turnId, threadId, agentId, by: actorOf(ctx) });
  }
  return { turn: turnOf(loadTurn(ctx, input.turnId)) };
}

// ---- record (the in-process engine's turns)

/**
 * A chat turn runs in the in-process turn engine, which keeps its own copy and mints its own turn id; the bridge in runtime.ts reports each turn here, so the turn is one engine_turns row (the turn
 * list, engine.turn.get and review sampling read it) and the log hears turn.started and then turn.completed, turn.failed or turn.cancelled (the agent's Working status follows them). The queue and
 * the lease stay the engine's own: this touches neither. Every call is safe to repeat: a turn already recorded answers with its row, and an ended turn is never ended twice. A finish that arrives for a
 * turn whose start was never recorded records the start first, so Working goes up and down exactly once.
 */
export async function turnRecord(
  ctx: EngineCtx,
  input: {
    threadId: string;
    turnId: string;
    agentId: string;
    phase: "started" | "waiting" | "completed" | "failed" | "cancelled";
    qseq: number;
    asker?: string;
    engine?: string;
    model?: string;
    accountRef?: string;
    tokensIn?: number;
    tokensOut?: number;
    costMicros?: number;
    code?: string;
    message?: string;
    stoppedBy?: { id: string; kind: "person" | "guest" | "agent" | "system" };
    resetsAt?: number;
    /** a failed turn whose work is not over: it goes on by itself at this time */
    waits?: number;
    /** the goal wake-up (`<wakeId>:<attempt>`) the agent had last begun when this turn ended */
    goalWake?: string;
    /** names of what a person's own request changed (turn-engine didOf); only on a completed turn */
    did?: string[];
    info?: TurnInfo;
  },
): Promise<{ turn: TurnOut }> {
  ensureExtra(ctx.db);
  for (const [field, v] of [
    ["tokensIn", input.tokensIn],
    ["tokensOut", input.tokensOut],
    ["costMicros", input.costMicros],
  ] as const) {
    if (v !== undefined && (!Number.isInteger(v) || v < 0))
      raise(ctx, "validation.bad_input", `${field} must be a whole number, zero or more.`, { field });
  }
  const now = ctx.now();
  // a retry made a queued row for this queue slot: the engine's turn is that retry, so the row takes its id instead of leaving a queued row behind for ever
  ctx.db.run(
    "UPDATE engine_turns SET turn_id = ?, state = 'running', started_at = ? WHERE thread_id = ? AND COALESCE(row_qseq, qseq) = ? AND state = 'queued' AND retry_of IS NOT NULL AND NOT EXISTS (SELECT 1 FROM engine_turns WHERE turn_id = ?)",
    input.turnId,
    now,
    input.threadId,
    input.qseq,
    input.turnId,
  );
  let row = rows(ctx, "SELECT * FROM engine_turns WHERE turn_id = ?", input.turnId)[0];
  if (!row) {
    // one queue row runs one turn at a time: an earlier one that still reads as running died with its server before it did anything, and this turn does its work
    ctx.db.run(
      "UPDATE engine_turns SET state = 'failed', ended_at = ?, error = ? WHERE thread_id = ? AND row_qseq = ? AND turn_id <> ? AND state = 'running'",
      now,
      JSON.stringify({
        code: "host_restarted",
        message: "The server stopped before this began. The work started again.",
        next: [{ kind: "wait", label: "Wait for the new answer" }],
        traceId: ctx.trace.traceId,
      } satisfies ErrShape),
      input.threadId,
      input.qseq,
      input.turnId,
    );
    // The in-process engine counts its turns from 1 on every boot, so its number can already be taken by an earlier run's row: the number is chosen inside the one INSERT (the next free one when taken),
    // never read first and written later, so two turns starting together cannot both take it.
    const engine = input.engine ?? "chat",
      model = input.model ?? "";
    ctx.db.run(
      `INSERT INTO engine_turns (turn_id, thread_id, agent_id, asker, account_ref, engine, model, placement, state, trace_id, run_id, qseq, started_at, ended_at, tokens_in, tokens_out, cost_micros, error, retry_of, row_qseq)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'host', 'running', ?, NULL,
         CASE WHEN EXISTS (SELECT 1 FROM engine_turns WHERE thread_id = ? AND qseq = ?) THEN (SELECT MAX(qseq) + 1 FROM engine_turns WHERE thread_id = ?) ELSE ? END,
         ?, NULL, 0, 0, 0, NULL, NULL, ?)`,
      input.turnId,
      input.threadId,
      input.agentId,
      input.asker ?? actorOf(ctx),
      input.accountRef ?? null,
      engine,
      model,
      ctx.trace.traceId,
      input.threadId,
      input.qseq,
      input.threadId,
      input.qseq,
      now,
      input.qseq,
    );
    ctx.emit("turn.started", input.threadId, {
      turnId: input.turnId,
      threadId: input.threadId,
      agentId: input.agentId,
      placement: "host",
      engine,
      model,
      ...(input.accountRef === undefined ? {} : { accountRef: input.accountRef }),
    });
    row = loadTurn(ctx, input.turnId);
  }
  // a Stop on work that waited for a full AI plan ends the turn that was told as waiting, though that try itself failed
  const heldEnd = input.phase === "cancelled" && str(row["state"]) === "failed" && stoppedWhileHeld(ctx, input.turnId);
  if (input.phase === "started" || (!isOpen(str(row["state"])) && !heldEnd)) return { turn: turnOf(row) };

  // a turn parked on a hold or a question: what it cost so far is kept now, the row waits, and the turn ends when its wake starts
  if (input.phase === "waiting") {
    ctx.db.run(
      "UPDATE engine_turns SET state = 'waiting', tokens_in = ?, tokens_out = ?, cost_micros = COALESCE(?, cost_micros) WHERE turn_id = ?",
      input.tokensIn ?? num(row["tokens_in"]),
      input.tokensOut ?? num(row["tokens_out"]),
      input.costMicros ?? null,
      input.turnId,
    );
    return { turn: turnOf(loadTurn(ctx, input.turnId)) };
  }
  const tokensIn = input.tokensIn ?? num(row["tokens_in"]),
    tokensOut = input.tokensOut ?? num(row["tokens_out"]);
  // what the turn engine saw is kept for the reply's Details, and the turn is priced once, at today's price (reply-info.ts); a cost the caller gave wins
  const priced = input.info
    ? saveTurnInfo(
        ctx.db,
        {
          turnId: input.turnId,
          threadId: input.threadId,
          model: input.model ?? str(row["model"]),
          ...(input.engine ? { driver: input.engine } : {}),
          tokensIn,
          tokensOut,
        },
        input.info,
        now,
      )
    : undefined;
  const costMicros = input.costMicros ?? priced?.micros ?? num(row["cost_micros"]);
  const error: ErrShape | undefined =
    input.phase === "failed"
      ? {
          code: input.code ?? "unknown",
          message: safeReason(input.code ?? "unknown", input.message ?? "The turn failed."),
          next: stepsFor(input.code, input.message),
          traceId: str(row["trace_id"]),
        }
      : undefined;
  ctx.db.run(
    "UPDATE engine_turns SET state = ?, ended_at = ?, tokens_in = ?, tokens_out = ?, cost_micros = ?, error = ?, engine = COALESCE(?, engine), model = COALESCE(?, model), account_ref = COALESCE(?, account_ref) WHERE turn_id = ?",
    input.phase,
    now,
    tokensIn,
    tokensOut,
    costMicros,
    error === undefined ? null : JSON.stringify(error),
    input.engine ?? null,
    input.model ?? null,
    input.accountRef ?? null,
    input.turnId,
  );
  ctx.db.run("DELETE FROM engine_turn_parks WHERE turn_id = ?", input.turnId);
  const threadId = input.threadId,
    agentId = input.agentId;
  const wakeOf = input.goalWake === undefined ? {} : { goalWake: input.goalWake };
  if (input.phase === "completed") {
    const askedBy = str(row["asker"]);
    const work = input.did?.length && askedBy ? { did: input.did, askedBy } : {};
    ctx.emit("turn.completed", threadId, { turnId: input.turnId, threadId, agentId, tokensIn, tokensOut, costMicros, ...wakeOf, ...work });
    await clearStuck(ctx, { agentId, asker: str(row["asker"]) });
    const durationMs = now - num(row["started_at"]);
    if (durationMs >= LONG_TASK_MS)
      ctx.emit("agent.task_finished", threadId, { agentId, threadId, turnId: input.turnId, durationMs });
    if (bucketOf(input.turnId) < (await samplePercent(ctx))) {
      ctx.db.run(
        "INSERT OR IGNORE INTO engine_review (turn_id, thread_id, agent_id, sampled_at, state) VALUES (?, ?, ?, ?, 'waiting')",
        input.turnId,
        threadId,
        agentId,
        now,
      );
    }
  } else if (input.phase === "failed") {
    ctx.emit("turn.failed", threadId, {
      turnId: input.turnId,
      threadId,
      agentId,
      code: input.code ?? "unknown",
      message: error?.message ?? "The turn failed.",
      ...wakeOf,
      ...(input.code === "provider.rate_limited" &&
      typeof input.resetsAt === "number" &&
      Number.isFinite(input.resetsAt)
        ? { resetsAt: Math.trunc(input.resetsAt) }
        : {}),
      ...(typeof input.waits === "number" && Number.isFinite(input.waits) ? { waits: Math.trunc(input.waits) } : {}),
    });
    if (error !== undefined)
      await blocked(ctx, { turnId: input.turnId, threadId, agentId, asker: str(row["asker"]) }, error);
  } else {
    if (input.stoppedBy) setTurnStop(ctx.db, input.turnId, input.stoppedBy);
    ctx.emit("turn.cancelled", threadId, {
      turnId: input.turnId,
      threadId,
      agentId,
      by: actorOf(ctx),
      ...(typeof input.reason === "string" && input.reason !== "" ? { reason: input.reason } : {}),
    });
  }
  return { turn: turnOf(loadTurn(ctx, input.turnId)) };
}

// ---- fallback

export function turnFallback(
  ctx: EngineCtx,
  input: { turnId: string; kind: "switch_model" | "backup_key"; to: string },
): { ok: boolean } {
  const t = loadTurn(ctx, input.turnId);
  const n = num(
    rows(ctx, "SELECT COALESCE(MAX(n), 0) + 1 AS n FROM engine_turn_fallbacks WHERE turn_id = ?", input.turnId)[0]?.[
      "n"
    ],
  );
  ctx.db.run(
    "INSERT INTO engine_turn_fallbacks (turn_id, n, kind, to_what, at) VALUES (?, ?, ?, ?, ?)",
    input.turnId,
    n,
    input.kind,
    input.to,
    ctx.now(),
  );
  // The turn now runs on what it fell back to; the record shows the model or key it ended on.
  if (input.kind === "switch_model")
    ctx.db.run("UPDATE engine_turns SET model = ? WHERE turn_id = ?", input.to, input.turnId);
  else ctx.db.run("UPDATE engine_turns SET account_ref = ? WHERE turn_id = ?", input.to, input.turnId);
  ctx.emit("turn.fallback_used", str(t["thread_id"]), {
    turnId: input.turnId,
    threadId: str(t["thread_id"]),
    kind: input.kind,
    to: input.to,
  });
  return { ok: true };
}

// ---- reads

interface Step {
  idx: number;
  kind: string;
  title: string;
  durationMs: number;
  ok: boolean;
}

function stepOf(block: Row, prevAt: number, mine: boolean): Step {
  let data: unknown = null;
  try {
    data = JSON.parse(str(block["data"]));
  } catch {
    data = null;
  }
  const d = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
  const own = typeof d["title"] === "string" ? d["title"] : typeof d["name"] === "string" ? d["name"] : undefined;
  // the worker's title or the tool's name is the asker's; anyone else reads the plain words of the live line
  const title = own === undefined ? str(block["kind"]) : mine ? own : stepWords(String(d["name"] ?? ""));
  const failed =
    (d["error"] !== undefined && d["error"] !== null && d["error"] !== false) ||
    d["ok"] === false ||
    d["denied"] === true;
  return {
    idx: num(block["idx"]),
    kind: str(block["kind"]),
    title,
    durationMs: Math.max(0, num(block["at"]) - prevAt),
    ok: !failed,
  };
}

/** The stored line of who paid and why (engine_turn_info); an older turn has none. */
function paidOf(ctx: EngineCtx, turnId: string): string | undefined {
  ensureInfo(ctx.db);
  try {
    const r = rows(ctx, "SELECT info FROM engine_turn_info WHERE turn_id = ?", turnId)[0];
    const p = r && typeof r["info"] === "string" ? (JSON.parse(r["info"]) as { paid?: unknown }).paid : undefined;
    return typeof p === "string" ? p : undefined;
  } catch {
    return undefined;
  }
}

const spendManager = (ctx: EngineCtx): boolean =>
  ctx.authorize({ perm: "ai.spend", level: "manage" }, { type: "space", id: ctx.space }).effect === "allow";
function withoutAccount<T extends { accountRef?: unknown }>(turn: T): T {
  const { accountRef: _gone, ...rest } = turn;
  return rest as T;
}

export async function turnGet(
  ctx: EngineCtx,
  input: { turnId: string },
): Promise<{
  what: {
    turn: TurnOut;
    machine: "host" | "device";
    keyUsed?: string;
    paid?: string;
    steps: Step[];
    denials: Array<{ cap: string; reason: string }>;
    fallbacks: Array<{ kind: string; to: string; at: number }>;
    reached?: string[];
  };
}> {
  const t = loadTurn(ctx, input.turnId);
  // which key paid, what it cost, which sites the engine reached and where it switched are the asker's, and the managers of AI spend's: everyone else who reads the chat is told only what ran (F51)
  const asked = str(t["asker"]) === actorOf(ctx);
  const full =
    asked || ctx.authorize({ perm: "ai.spend", level: "manage" }, { type: "space", id: ctx.space }).effect === "allow";
  // the turn of a chat you cannot open does not exist for you, as the chat itself does not (its id alone used to be enough to read it); a manager of AI spend outside the chat still sees who ran, who paid and what it cost, never what the agent did there
  const open = asked || (await isInChat(ctx, str(t["thread_id"]), "view"));
  if (!full && !open) raise(ctx, "validation.not_found", "There is no such turn.", { turnId: input.turnId });
  const blocks = rows(ctx, "SELECT * FROM engine_turn_blocks WHERE turn_id = ? ORDER BY idx ASC", input.turnId);
  let prev = num(t["started_at"]);
  const steps: Step[] = [];
  const denials: Array<{ cap: string; reason: string }> = [];
  for (const b of blocks) {
    steps.push(stepOf(b, prev, asked));
    prev = num(b["at"]);
    if (str(b["kind"]) === "tool_result") {
      try {
        const d = JSON.parse(str(b["data"])) as Record<string, unknown> | null;
        if (d && d["denied"] === true) {
          const cap = typeof d["cap"] === "string" ? d["cap"] : str(d["name"]);
          const reason = typeof d["reason"] === "string" ? d["reason"] : "Not allowed";
          denials.push(asked ? { cap, reason } : { cap: stepClass(cap), reason: "Not allowed" });
        }
      } catch {
        /* a block that is not JSON has no denial to show */
      }
    }
  }
  const fallbacks = rows(
    ctx,
    "SELECT kind, to_what, at FROM engine_turn_fallbacks WHERE turn_id = ? ORDER BY n ASC",
    input.turnId,
  ).map((f) => ({ kind: str(f["kind"]), to: str(f["to_what"]), at: num(f["at"]) }));
  const key = optStr(t["account_ref"]);
  // where its engine went on the internet while it ran (egress-log.ts): the hosts reached, and each refusal as a denial
  const net = egressOfTurn(ctx.db, {
    threadId: str(t["thread_id"]),
    person: str(t["asker"]),
    from: num(t["started_at"]),
    to: t["ended_at"] === null || t["ended_at"] === undefined ? ctx.now() : num(t["ended_at"]),
  });
  for (const r of full ? net.refused : [])
    denials.push({ cap: "internet", reason: `${r.host}:${r.port} blocked: ${REFUSAL_WORDS[r.reason]}` });
  const firstRan = Array.isArray(t["ran_on"]) ? (t["ran_on"] as Array<{ kind?: string }>)[0]?.kind : undefined;
  return {
    what: {
      turn: full ? turnOf(t) : withoutAccount(turnOf(t)),
      machine: str(t["placement"]) === "device" || firstRan === "computer" ? "device" : "host",
      ...(key === undefined || !full ? {} : { keyUsed: key }),
      ...(full && paidOf(ctx, input.turnId) ? { paid: paidOf(ctx, input.turnId) } : {}),
      steps: open ? steps : [],
      denials: !open ? [] : full ? denials : denials.filter((d) => d.cap !== "internet"),
      fallbacks: full ? fallbacks : fallbacks.map((f) => ({ kind: f.kind, to: "", at: f.at })),
      ...(full && open && net.reached.length > 0 ? { reached: net.reached } : {}),
    },
  };
}

export function turnsList(
  ctx: EngineCtx,
  input: { threadId: string; state?: TurnState[]; cursor?: string; limit?: number },
): { turns: TurnOut[]; next?: string; total?: number } {
  ensureExtra(ctx.db);
  const states = input.state && input.state.length > 0 ? input.state : null;
  // read from the queue each time, never kept on the turn: a Stop or an early start ends the wait
  const waiting = new Map(
    rows(
      ctx,
      "SELECT turn_id, held_until FROM engine_thread_queue WHERE thread_id = ? AND state = 'queued' AND held_until IS NOT NULL AND turn_id IS NOT NULL",
      input.threadId,
    ).map((q) => [str(q["turn_id"]), num(q["held_until"])] as const),
  );
  const where = states ? ` AND state IN (${states.map(() => "?").join(", ")})` : "";
  const all = rows(
    ctx,
    `SELECT * FROM engine_turns WHERE thread_id = ?${where} ORDER BY started_at DESC, qseq DESC`,
    input.threadId,
    ...(states ?? []),
  ).map((r) => {
    const until = waiting.get(str(r["turn_id"]));
    const out: TurnOut = { ...turnOf(withNode(ctx, r)), ...(until === undefined ? {} : { waitsUntil: until }) };
    // the account a turn ran on is the asker's, and the managers of AI spend's (F51)
    return str(r["asker"]) === actorOf(ctx) || spendManager(ctx) ? out : withoutAccount(out);
  });
  const p = pageOf(all, input);
  return { turns: p.items, ...(p.next === undefined ? {} : { next: p.next }), total: p.total };
}

/** The turn `t` is being worked on: the chat is held and its queue row is running. Takes the time now. A row a stopped server left behind is not work. */
export const RUNNING_NOW = `t.state = 'running'
       AND EXISTS (SELECT 1 FROM engine_thread_lease l WHERE l.thread_id = t.thread_id AND l.expires_at > ?)
       AND EXISTS (SELECT 1 FROM engine_thread_queue q WHERE q.thread_id = t.thread_id AND q.qseq = COALESCE(t.row_qseq, t.qseq) AND q.state IN ('running', 'stopping'))`;

/**
 * The turns running now with the machine each runs on (the Machines page's "what runs here"): the agent, the asker, when it started and where. No message, title or file: a private chat's content is not
 * for whoever reads a machine. Never a person's call: the Machines module asks, from inside the Space. The chat's id goes with each, for the Machines module to ask whether its reader may open it.
 * `waiting`: also the answers that wait for a person's yes. They hold no machine, so whoever counts running turns does not ask for them.
 */
export function turnsRunning(
  ctx: EngineCtx,
  input: { waiting?: boolean },
): {
  turns: Array<{
    turnId: string;
    threadId: string;
    waiting?: true;
    agentId: string;
    asker: string;
    startedAt: number;
    where: { kind: "computer" | "server" | "space"; name: string; nodeId?: string };
  }>;
} {
  ensureExtra(ctx.db);
  if (!isSystemCall(ctx as { depth?: number; principal?: { kind: string; id: string }; forwarded?: boolean }))
    return raise(ctx, "permission.no_grant", "Only the Space reads which turns are running.");
  // only what somebody is working on: the chat is held and the queue row is running. A row left behind by a server that stopped is not work (lost-turns.ts closes it)
  const out = rows(
    ctx,
    `SELECT t.* FROM engine_turns t WHERE (${RUNNING_NOW})
       OR (? = 1 AND t.state = 'waiting' AND EXISTS (SELECT 1 FROM engine_turn_parks p WHERE p.turn_id = t.turn_id AND (p.task_id IS NOT NULL OR p.block_id IS NOT NULL)))
     ORDER BY t.started_at DESC LIMIT 200`,
    ctx.now(),
    input.waiting === true ? 1 : 0,
  ).map((r) => withNode(ctx, r));
  return {
    turns: out.map((t) => {
      const ran = (
        Array.isArray(t["ran_on"])
          ? (t["ran_on"] as Array<{ kind: "computer" | "server" | "space"; name: string; nodeId?: string }>)
          : []
      ).at(-1);
      const node = nodeOfTurn(ctx.db, str(t["turn_id"]));
      return {
        turnId: str(t["turn_id"]),
        threadId: str(t["thread_id"]),
        ...(str(t["state"]) === "waiting" ? { waiting: true as const } : {}),
        agentId: str(t["agent_id"]),
        asker: str(t["asker"]),
        startedAt: num(t["started_at"]),
        where: {
          kind: ran?.kind ?? "space",
          name: ran?.name ?? "the Space's server",
          ...(node ? { nodeId: node } : {}),
        },
      };
    }),
  };
}

// ---- retry

export async function turnRetry(
  ctx: EngineCtx,
  input: { turnId: string; model?: string; provider?: string; accountRef?: string },
): Promise<{ turn: TurnOut }> {
  let old = loadTurn(ctx, input.turnId);
  // whoever may not write in the chat hears the same as for a turn that does not exist
  if (!(await isInChat(ctx, str(old["thread_id"]), "use")))
    raise(ctx, "validation.not_found", "There is no such turn.", { turnId: input.turnId });
  // an old failure can still be on the screen: what counts is the newest try made from it
  for (;;) {
    const next = rows(ctx, "SELECT * FROM engine_turns WHERE retry_of = ? ORDER BY started_at DESC, rowid DESC LIMIT 1", str(old["turn_id"]))[0];
    if (!next) break;
    // a try the chat threw away before it began is no try: its turn still says queued
    if (str(next["state"]) === "queued" && str(rowOf(ctx, str(next["thread_id"]), num(next["row_qseq"] ?? next["qseq"]))?.["state"]) === "cancelled") break;
    old = next;
  }
  if (str(old["state"]) !== "failed" && str(old["state"]) !== "cancelled") {
    // queued, running or finished: a second click, or the old card again, runs nothing twice
    if (str(old["turn_id"]) !== input.turnId) return { turn: turnOf(old) };
    raise(ctx, "validation.precondition_failed", "Only a failed or stopped turn can be retried.", {
      turnId: input.turnId,
      state: str(old["state"]),
    });
  }
  const spend = rows(ctx, "SELECT paused FROM engine_spend_state WHERE id = 'space'")[0];
  if (spend && num(spend["paused"]) === 1)
    raise(ctx, "permission.limit", "AI spend is paused in this Space.", { reason: "spend_paused" });
  const model = input.model ?? str(old["model"]);
  const policy = await readPolicy(ctx);
  const why = blockedBy(policy, { model, ...(input.provider === undefined ? {} : { provider: input.provider }) });
  if (why !== null)
    raise(
      ctx,
      "permission.provider_label",
      `${input.model ?? input.provider ?? model} is not allowed by this Space's AI policy.`,
      { reason: why },
    );
  const threadId = str(old["thread_id"]);
  // the Install button on a turn whose engine was missing is this retry: the try starts afresh, so the turn waits for the install again instead of handing over to another account
  if (str(old["error"]).includes("engine.cli_missing")) engines()?.forget();
  const oldSeq = num(old["row_qseq"] ?? old["qseq"]);
  const oldQ = rowOf(ctx, threadId, oldSeq);
  const queue = sqlQueue(ctx.db, () => ctx.now());
  const agentId = str(old["agent_id"]);
  const engine = engineIfBound();
  const pick = async (): Promise<void> => {
    if (!engine) return;
    await open(ctx, threadId);
    if (actorOf(ctx).startsWith("usr_")) engine.personTries(threadId, agentId);
    if (input.model !== undefined || input.accountRef !== undefined)
      engine.setAgent(threadId, agentId, {
        ...(input.model === undefined ? {} : { model: input.model }),
        ...(input.accountRef === undefined ? {} : { accountRef: input.accountRef }),
      });
    engine.kick(threadId);
  };
  // the work of this turn never ended: it waits for its account, runs again or is done by a later try. Try again makes no second copy of it, it only starts it now.
  if (oldQ && oldQ["held_until"] != null && ["queued", "running", "consumed", "done"].includes(str(oldQ["state"]))) {
    const row = str(oldQ["state"]) === "consumed" ? (rowOf(ctx, threadId, num(oldQ["folded_into"])) ?? oldQ) : oldQ;
    const latest = row["turn_id"] == null ? undefined : loadTurnIfAny(ctx, str(row["turn_id"]));
    const over = str(row["state"]) === "done" && (!latest || str(latest["state"]) !== "completed");
    if (!over) {
      if (str(row["state"]) === "queued") {
        queue.hold(threadId, num(row["qseq"]), ctx.now());
        await pick();
      }
      return { turn: turnOf(latest ?? old) };
    }
  }
  const kind = (oldQ ? str(oldQ["kind"]) : "message") as Kind;
  const messageId = oldQ ? optStr(oldQ["message_id"]) : undefined;
  // words typed on Home, or the job they became, are that again at every try
  const again = messageId === undefined ? undefined : aboutAgain(queue.list(threadId), messageId, agentId);
  const item = queue.enqueue({
    threadId,
    kind,
    messageId: messageId ?? null,
    agentId: str(old["agent_id"]),
    from: actorOf(ctx),
    priority: 0,
    enqueuedAt: ctx.now(),
    routine: oldQ ? num(oldQ["routine"]) === 1 : false,
    steer: false,
    // trying a hello again is still the hello: no tools
    ...(oldQ && str(oldQ["about"]) === HELLO ? { about: HELLO } : again ? { about: again } : {}),
    after: [oldSeq],
  });
  // the messages that were read together in the failed turn are read together again
  queue.relink(threadId, oldSeq, item.qseq);
  const turnId = mintId("trn", ctx.now());
  ctx.db.run(
    `INSERT INTO engine_turns (turn_id, thread_id, agent_id, asker, account_ref, engine, model, placement, state, trace_id, run_id, qseq, started_at, ended_at, tokens_in, tokens_out, cost_micros, error, retry_of, row_qseq)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, NULL,
       CASE WHEN EXISTS (SELECT 1 FROM engine_turns WHERE thread_id = ? AND qseq = ?) THEN (SELECT MAX(qseq) + 1 FROM engine_turns WHERE thread_id = ?) ELSE ? END,
       ?, NULL, 0, 0, 0, NULL, ?, ?)`,
    turnId,
    threadId,
    str(old["agent_id"]),
    actorOf(ctx),
    input.accountRef ?? optStr(old["account_ref"]) ?? null,
    str(old["engine"]),
    model,
    str(old["placement"]),
    ctx.trace.traceId,
    threadId,
    item.qseq,
    threadId,
    item.qseq,
    ctx.now(),
    str(old["turn_id"]),
    item.qseq,
  );
  ctx.emit("turn.queued", threadId, {
    threadId,
    agentId: str(old["agent_id"]),
    kind,
    qseq: item.qseq,
    ...(messageId === undefined ? {} : { messageId }),
  });
  // the row is durable, but the engine runs what it is told about: without this the retry sat in the queue until the next message came along
  await pick();
  return { turn: turnOf(loadTurn(ctx, turnId)) };
}
