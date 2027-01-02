// @reads /modules/engine/migrations/0001_init.sql
// @reads /modules/engine/migrations/0002_usage_item.sql
// @reads /modules/engine/migrations/0003_unblock.sql
// @reads /modules/engine/migrations/0004_capture_state.sql
// @reads /modules/engine/migrations/0005_step_turns.sql
// @reads /modules/engine/migrations/0007_mcp_oauth.sql
// @reads /modules/engine/migrations/0033_baton_lead.sql
// @reads /modules/engine/migrations/0048_swarm.sql
// Durable rows of the engine module: the SQL behind the turn engine's ports (messages, thread queue, thread lease, parked tool calls),
// plus the id minting and the period keys the handlers share. Every statement names an engine_* table, which is all ctx.db lets a module touch.
// The migration file is the one source of the schema: ensure() runs it statement by statement (all IF NOT EXISTS), so a handler call on a fresh database works.
import { readFileSync } from "node:fs";
import { fail, keptForRestart } from "../../host/src/routes/errors.ts";
import { mintUuid } from "../../lib/ids.ts";
import type { TurnEngine } from "../../agent/src/turn-engine/engine.ts";
import { LEASE_TTL_MS } from "../../agent/src/turn-engine/lease.ts";
import type { LeaseRow, LeaseStore } from "../../agent/src/turn-engine/lease.ts";
import { wordAfter } from "./word.ts";
import type { NewItem, QueueStore } from "../../agent/src/turn-engine/queue.ts";
import type { MessageStore, WaitRow, WaitStore } from "../../agent/src/turn-engine/stores.ts";
import { UNTOLD_LIKE } from "../../agent/src/turn-engine/journal.ts";
import type { JournalEntry, JournalStore } from "../../agent/src/turn-engine/journal.ts";
import { JOB_KEPT_MS, JOB_LIKE } from "../../agent/src/turn-engine/jobs.ts";
import type {
  Author,
  EngineSession,
  QueueItem,
  QueueKind,
  QueueState,
  SessionSpec,
  StoredMessage,
} from "../../agent/src/turn-engine/types.ts";
import type { RouteMention } from "../../lib/route.ts";

/** What the module needs of ctx.db (the host's ScopedDb has this shape). */
export interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): { changes: number };
  /** all the writes of fn, or none (absent on a database without transactions) */
  batch?<T>(fn: () => T): T;
}

type ErrorCode = Parameters<typeof fail>[0];

/** The part of the host Ctx these handlers read. A test passes a small object; the host passes the full Ctx. */
export interface EngineCtx {
  space: string;
  principal: { kind: "person" | "agent" | "actor" | "service"; id: string };
  actingFor?: string | undefined;
  /** The chat the caller works in, set by the server for an agent's tool call (never by the agent). */
  thread?: string | undefined;
  /** What started the turn this call was made in, stamped by the tool layer (never by the agent). */
  turn?: { kind: string; row?: number | undefined; messageId?: string | undefined; authorKind?: string | undefined; authorId?: string | undefined } | undefined;
  depth?: number | undefined;
  forwarded?: boolean | undefined;
  /** Which door the call came through, set by the host ("engine" for the turn engine's own calls). */
  origin?: string | undefined;
  /** On a nested call: the capability whose handler made it (set by the pipeline). */
  callerCap?: string | undefined;
  trace: { traceId: string };
  now(): number;
  db: Db;
  emit(name: `${string}.${string}`, subject: string, payload: unknown): unknown;
  call(cap: string, input: unknown, as?: string): Promise<unknown>;
  authorize(
    action: { perm: string | null; level: "view" | "use" | "edit" | "manage" },
    resource: { type: string; id: string | null },
  ): { effect: "allow" | "deny" | "hold" };
  log: {
    warn(msg: string, attrs?: Record<string, unknown>): void;
    debug?(msg: string, attrs?: Record<string, unknown>): void;
  };
}

/** Throw the catalogue error for this call. */
export function raise(
  ctx: Pick<EngineCtx, "trace">,
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>,
): never {
  throw fail(code, ctx.trace.traceId, { message, ...(details ? { details } : {}) });
}

/** Who did it: the person an agent acts for, else the caller. */
export const actorOf = (ctx: Pick<EngineCtx, "principal" | "actingFor">): string => ctx.actingFor ?? ctx.principal.id;

// The engine that runs on this host. The host binds it at boot (impl.ts); handlers reach it through boundEngine().
let bound: TurnEngine | null = null;
export function bindEngine(engine: TurnEngine | null): void {
  bound = engine;
}

// Holds a parked turn waited on, kept after its wait row is gone (lane f-wire, 12 Nov): the wake that continues the turn removes the row when it starts, and engine.hold_answered, which hears the same
// gate.approved, must still know the hold was a parked turn's, or it wakes the agent a second time with the person's newest message as its trigger, before that message's ask is read.
const parkedHolds = new Set<string>();
export const noteParked = (taskId: string): void => {
  parkedHolds.add(taskId);
  if (parkedHolds.size > 2_000) parkedHolds.delete(parkedHolds.values().next().value as string);
};
/** Did a parked turn wait on this hold (its row may be gone already)? */
export const wasParked = (taskId: string): boolean => parkedHolds.has(taskId);
/**
 * True from the moment the server starts closing its engine until the next engine host half is bound. An event the engine cannot take in that time is NOT consumed: the host moves a consumer's
 * cursor past an event it answers (even with "skipped"), so a message that arrived while the server was shutting down would never get its turn. The consumers throw instead and the event is
 * delivered again after the restart.
 */
let stopping = false;
/** Whose databases the stopping engine served (EngineHostSeam.ours): where two daemons share the process, the one that keeps running is not held up by the other's stop. */
let stoppingOurs: ((db: unknown) => boolean) | null = null;
export const setEngineStopping = (v: boolean, ours?: (db: unknown) => boolean): void => {
  stopping = v;
  stoppingOurs = v ? (ours ?? null) : null;
};
export const engineStopping = (): boolean => stopping;
/**
 * Called by an engine consumer before it does anything, and again where it finds no engine: while the server is stopping the event must be kept for the next start, never skipped. It throws the
 * host's kept error (internal.unavailable, reason kept_for_restart), which the hook runner does not count as a failed try, so no number of passes during one shutdown can turn it into a skip.
 * Call it before the consumer's first side effect (a claim, a post, a deleted row): the event is delivered again in full.
 */
export function keepForRestart(ctx?: Pick<EngineCtx, "trace"> & Partial<Pick<EngineCtx, "db">>): void {
  if (stopping && !(stoppingOurs && ctx?.db && !stoppingOurs(ctx.db)))
    throw keptForRestart(
      ctx?.trace.traceId ?? "0".repeat(32),
      "The engine is stopping, so this event is kept and delivered again when the server is back.",
    );
}
/** The engine on this host, or null where none runs. */
export const engineIfBound = (): TurnEngine | null => bound;

/** The session opener of this host (its pool and its warm hint), bound with the engine; null where the engine runs on a scripted provider. */
export interface BoundOpener {
  warm(spec: SessionSpec): void;
  pool: {
    status(): {
      sessions: Array<{ driver: string; warm: number; max: number; hits: number; misses: number }>;
      totalWarm: number;
    };
  };
}
let boundOpener: BoundOpener | null = null;
export function bindOpener(o: BoundOpener | null): void {
  boundOpener = o;
}
export const openerOf = (): BoundOpener | null => boundOpener;

/** The way an automation's AI step opens a session: the same opener the chat engine uses (null where the engine has none). */
export type StepOpen = (spec: SessionSpec) => Promise<EngineSession>;
let boundStepOpen: StepOpen | null = null;
export function bindStepOpen(o: StepOpen | null): void {
  boundStepOpen = o;
}
export const stepOpenOf = (): StepOpen | null => boundStepOpen;
export function boundEngine(ctx: Pick<EngineCtx, "trace">): TurnEngine {
  if (!bound) raise(ctx, "internal.unavailable", "The engine is not running on this host.");
  return bound;
}

const SCHEMA = [
  "0001_init.sql",
  "0002_usage_item.sql",
  "0003_unblock.sql",
  "0004_capture_state.sql",
  "0005_step_turns.sql",
  "0006_task_baton.sql",
  "0007_mcp_oauth.sql",
  "0008_crew.sql",
  "0009_crew_wait.sql",
  "0010_queue_touched.sql",
  "0011_paid_fallback.sql",
  "0012_model_cache.sql",
  "0013_tool_use.sql",
  "0014_queue_stop_reason.sql",
  "0015_typed_message.sql",
  "0016_own_subagent.sql",
  "0017_rewind.sql",
  "0018_rewind_undo.sql",
  "0019_rewind_state.sql",
  "0020_own_background.sql",
  "0021_turn_journal.sql",
  "0022_turn_journal_key.sql",
  "0023_journal_scrubbed.sql",
  "0024_wait_cause.sql",
  "0026_cost_tags.sql",
  "0027_tool_cost_key.sql",
  "0028_step_usage.sql",
  "0029_handoff.sql",
  "0030_reply_outbox.sql",
  "0031_one_wake.sql",
  "0032_held_until.sql",
  "0033_baton_lead.sql",
  "0034_wait_wakes.sql",
  "0035_wait_held.sql",
  "0036_wake_about.sql",
  "0037_agent_hello.sql",
  "0038_wake_ask.sql",
  "0039_pressed_message.sql",
  "0041_keep_steps.sql",
  "0042_own_command.sql",
  "0043_own_answer.sql",
  "0044_named_key.sql",
  "0045_answer_talk.sql",
  "0046_word.sql",
  "0047_hearts.sql",
  "0048_pick_asked.sql",
  "0048_swarm.sql",
  "0049_typed_card.sql",
]
  .map((f) => readFileSync(new URL(`./migrations/${f}`, import.meta.url), "utf8"))
  .join("\n")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);

const ready = new WeakSet<object>();

/** Make sure the engine tables exist. One cheap probe per handle; the CREATE ... IF NOT EXISTS statements run only when it fails (a host that ran the migration pays nothing). */
export function ensure(db: Db): void {
  if (ready.has(db)) return;
  try {
    db.all("SELECT note_text FROM engine_incident_notes WHERE incident_id = ?", "probe");
    db.all("SELECT item_id FROM engine_usage_item WHERE turn_id = ?", "probe");
    db.all("SELECT task_id FROM engine_unblock WHERE task_id = ?", "probe");
    db.all("SELECT person FROM engine_capture_state WHERE thread_id = ?", "probe");
    db.all("SELECT key FROM engine_step_turns WHERE key = ?", "probe");
    db.all("SELECT lead_told_at FROM engine_task_baton WHERE task_id = ?", "probe");
    db.all("SELECT job_id FROM engine_crew_job WHERE job_id = ?", "probe");
    db.all("SELECT scrubbed FROM engine_turn_journal WHERE turn_id = ?", "probe");
    db.all("SELECT wait_id FROM engine_crew_wait WHERE wait_id = ?", "probe");
    db.all("SELECT touched FROM engine_thread_queue WHERE thread_id = ?", "probe");
    db.all("SELECT ref FROM engine_paid_ok WHERE thread_id = ?", "probe");
    db.all("SELECT account_ref FROM engine_model_cache WHERE account_ref = ?", "probe");
    db.all("SELECT agent_id FROM engine_tool_use WHERE agent_id = ?", "probe");
    db.all("SELECT stop_reason FROM engine_thread_queue WHERE thread_id = ?", "probe");
    db.all("SELECT message_id FROM engine_typed_message WHERE thread_id = ?", "probe");
    db.all("SELECT own FROM engine_pressed_message WHERE thread_id = ?", "probe");
    db.all("SELECT word_look FROM engine_thread_queue WHERE thread_id = ?", "probe");
    db.all("SELECT word_look FROM engine_word WHERE id = ?", "probe");
    db.all("SELECT call_id FROM engine_own_subagent WHERE thread_id = ?", "probe");
    db.all("SELECT undo_sha FROM engine_rewind WHERE thread_id = ?", "probe");
    db.all("SELECT state FROM engine_rewind WHERE thread_id = ?", "probe");
    db.all("SELECT background FROM engine_own_subagent WHERE thread_id = ?", "probe");
    db.all("SELECT cause FROM engine_waits WHERE task_id = ?", "probe");
    db.all("SELECT project_id, tool FROM engine_usage WHERE turn_id = ?", "probe");
    db.all("SELECT tool FROM engine_tool_cost WHERE id = ?", "probe");
    db.all("SELECT provider_key FROM engine_tool_cost WHERE id = ?", "probe");
    db.all("SELECT unknown_cost FROM engine_tool_cost WHERE id = ?", "probe");
    db.all("SELECT step_id FROM engine_step_usage WHERE turn_id = ?", "probe");
    db.all("SELECT person_told_at FROM engine_thread_queue WHERE thread_id = ?", "probe");
    db.all("SELECT message_id FROM engine_reply_outbox WHERE message_id = ?", "probe");
    db.all("SELECT folded_into FROM engine_thread_queue WHERE thread_id = ?", "probe");
    db.all("SELECT held_until, told_until, turn_id, own_clock, about FROM engine_thread_queue WHERE thread_id = ?", "probe");
    db.all("SELECT agent_id FROM engine_hello WHERE agent_id = ?", "probe");
    db.all("SELECT told_base FROM engine_keep WHERE thread_id = ?", "probe");
    db.all("SELECT command FROM engine_own_subagent WHERE thread_id = ?", "probe");
    db.all("SELECT item FROM engine_named_key WHERE thread = ?", "probe");
    db.all("SELECT talk_seq FROM engine_messages WHERE id = ?", "probe");
    db.all("SELECT person FROM engine_hearts WHERE message_id = ?", "probe");
    db.all("SELECT tries FROM engine_pick_wait WHERE message_id = ?", "probe");
    db.all("SELECT task_id FROM engine_swarm WHERE id = ?", "probe");
    db.all("SELECT claimed FROM engine_swarm_helper WHERE id = ?", "probe");
    db.all("SELECT card FROM engine_typed_message WHERE thread_id = ?", "probe");
  } catch {
    // a database that has most of the tables (an older build) runs the whole list again: an ALTER that was already applied says "duplicate column" and is not a failure
    for (const stmt of SCHEMA) {
      try {
        db.run(stmt);
      } catch (e) {
        if (!/duplicate column/i.test(e instanceof Error ? e.message : String(e))) throw e;
      }
    }
  }
  ready.add(db);
}

type Row = Record<string, unknown>;
const rows = (db: Db, sql: string, ...args: unknown[]): Row[] => db.all(sql, ...args) as Row[];
const str = (v: unknown): string => String(v ?? "");
const num = (v: unknown): number => Number(v ?? 0);
const orNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

// ---- ids

/** Contract ids are `<prefix>_<lowercase alphanumerics>`, trace ids are 32 hex. The engine asks for `m` (message), `t` (turn) and `tr` (trace). */
export function mintEngineId(prefix: string, now: number = Date.now()): string {
  const compact = mintUuid(now).replaceAll("-", "");
  if (prefix === "tr") return compact;
  const map: Record<string, string> = { m: "msg", t: "trn", q: "qid" };
  return `${map[prefix] ?? prefix}_${compact}`;
}

export const mintId = (prefix: string, now: number = Date.now()): string =>
  `${prefix}_${mintUuid(now).replaceAll("-", "")}`;

// ---- periods (UTC)

export const dayKey = (at: number): string => new Date(at).toISOString().slice(0, 10);
export const monthKey = (at: number): string => new Date(at).toISOString().slice(0, 7);
export const dayStart = (at: number): number => Date.parse(`${dayKey(at)}T00:00:00.000Z`);
export const monthStart = (at: number): number => Date.parse(`${monthKey(at)}-01T00:00:00.000Z`);

// ---- messages

function messageOf(r: Row): StoredMessage {
  return {
    id: str(r["id"]),
    threadId: str(r["thread_id"]),
    threadSeq: num(r["thread_seq"]),
    author: { kind: str(r["author_kind"]) === "agent" ? "agent" : "person", id: str(r["author_id"]) } satisfies Author,
    mentions: JSON.parse(str(r["mentions"])) as RouteMention[],
    depth: num(r["depth"]),
    body: str(r["body"]),
    ...(r["talk_seq"] == null ? {} : { talkSeq: num(r["talk_seq"]) }),
  };
}

// The id the next appended message must carry. The chat bridge sets it around engine.receive so a person's message is stored under the id chat gave it: one id for one message in both tables.
// `writtenAt` is when chat saved it: the copy is made a moment later, and a Stop can come in between.
let forcedId: string | null = null;
let forcedAt: number | undefined;
export function withMessageId<T>(id: string, fn: () => T, writtenAt?: number): T {
  forcedId = id;
  forcedAt = writtenAt;
  try {
    return fn();
  } finally {
    forcedId = null;
    forcedAt = undefined;
  }
}

export function sqlMessages(db: Db, now: () => number = Date.now): MessageStore {
  ensure(db);
  return {
    append(given) {
      const msg = forcedId === null ? given : { ...given, id: forcedId };
      const at = forcedAt ?? now();
      forcedId = null;
      forcedAt = undefined;
      // The sequence is taken in the same statement as the insert; two hosts racing for one number lose on the unique index and retry.
      for (let attempt = 0; ; attempt++) {
        try {
          db.run(
            `INSERT INTO engine_messages (id, thread_id, thread_seq, author_kind, author_id, mentions, depth, body, at, talk_seq)
             VALUES (?, ?, (SELECT COALESCE(MAX(thread_seq), 0) + 1 FROM engine_messages WHERE thread_id = ?), ?, ?, ?, ?, ?, ?, ?)`,
            msg.id,
            msg.threadId,
            msg.threadId,
            msg.author.kind,
            msg.author.id,
            JSON.stringify(msg.mentions),
            msg.depth,
            msg.body,
            at,
            msg.talkSeq ?? null,
          );
          break;
        } catch (e) {
          if (attempt >= 4 || !/unique|constraint/i.test(e instanceof Error ? e.message : "")) throw e;
        }
      }
      const r = rows(db, "SELECT * FROM engine_messages WHERE id = ?", msg.id)[0];
      if (!r) throw new Error("message was not stored");
      return messageOf(r);
    },
    get(id) {
      const r = rows(db, "SELECT * FROM engine_messages WHERE id = ?", id)[0];
      return r ? messageOf(r) : null;
    },
    recent(threadId, limit) {
      return rows(
        db,
        "SELECT * FROM engine_messages WHERE thread_id = ? ORDER BY thread_seq DESC LIMIT ?",
        threadId,
        limit,
      )
        .map(messageOf)
        .reverse();
    },
  };
}

// ---- thread queue

function itemOf(r: Row): QueueItem {
  return {
    threadId: str(r["thread_id"]),
    qseq: num(r["qseq"]),
    kind: str(r["kind"]) as QueueKind,
    messageId: orNull(r["message_id"]),
    agentId: str(r["agent_id"]),
    from: str(r["from_principal"]),
    priority: num(r["priority"]),
    state: str(r["state"]) as QueueState,
    enqueuedAt: num(r["enqueued_at"]),
    routine: num(r["routine"]) === 1,
    steer: num(r["steer"]) === 1,
    ...(num(r["touched"]) === 1 ? { touched: true } : {}),
    ...(r["folded_into"] == null ? {} : { into: num(r["folded_into"]) }),
    ...(r["held_until"] == null ? {} : { heldUntil: num(r["held_until"]) }),
    ...(r["told_until"] == null ? {} : { toldUntil: num(r["told_until"]) }),
    ...(r["turn_id"] == null ? {} : { turnId: str(r["turn_id"]) }),
    ...(num(r["own_clock"]) === 1 ? { ownClock: true } : {}),
    ...(r["about"] == null ? {} : { about: str(r["about"]) }),
    ...(r["ask_id"] == null ? {} : { ask: str(r["ask_id"]) }),
    ...(typeof r["stop_reason"] === "string" && r["stop_reason"] !== ""
      ? { stopReason: r["stop_reason"] as string }
      : {}),
  };
}

const ORDER = "ORDER BY priority DESC, qseq ASC";

/** Which times a row gets when it reaches a state. The first time stands, so a turn that runs again after a restart does not make its message look newer (0029_handoff.sql). */
const TIMES: Partial<Record<QueueState, readonly string[]>> = {
  running: ["seen_at"],
  consumed: ["seen_at", "picked_at"],
  done: ["done_at"],
};

/** The turn of this row ended: so did the messages that were read in it. */
export function foldedDone(db: Db, threadId: string, qseq: number, at: number): void {
  db.run(
    "UPDATE engine_thread_queue SET done_at = COALESCE(done_at, ?) WHERE thread_id = ? AND folded_into = ? AND state = 'consumed'",
    at,
    threadId,
    qseq,
  );
}

export function sqlQueue(db: Db, now: () => number): QueueStore {
  ensure(db);
  const relink = (threadId: string, from: number, to: number): void => {
    db.run("UPDATE engine_thread_queue SET folded_into = ? WHERE thread_id = ? AND folded_into = ?", to, threadId, from);
  };
  const reach = (threadId: string, qseq: number, state: QueueState): void => {
    const cols = TIMES[state] ?? [];
    db.run(
      `UPDATE engine_thread_queue SET ${["state = ?", ...cols.map((c) => `${c} = COALESCE(${c}, ?)`)].join(", ")} WHERE thread_id = ? AND qseq = ?`,
      state,
      ...cols.map(() => now()),
      threadId,
      qseq,
    );
    // back in the queue it stands on its own again
    if (state === "queued")
      db.run("UPDATE engine_thread_queue SET folded_into = NULL WHERE thread_id = ? AND qseq = ?", threadId, qseq);
    if (state === "done") foldedDone(db, threadId, qseq, now());
  };
  const queued = (threadId: string): QueueItem[] =>
    rows(db, `SELECT * FROM engine_thread_queue WHERE thread_id = ? AND state = 'queued' ${ORDER}`, threadId).map(
      itemOf,
    );
  return {
    enqueue(item: NewItem) {
      const word = item.word ?? (item.after ? wordAfter(db, item.threadId, item.after) : undefined);
      for (let attempt = 0; ; attempt++) {
        const next = num(
          rows(
            db,
            "SELECT COALESCE(MAX(qseq), 0) + 1 AS n FROM engine_thread_queue WHERE thread_id = ?",
            item.threadId,
          )[0]?.["n"],
        );
        try {
          db.run(
            `INSERT INTO engine_thread_queue (thread_id, qseq, kind, message_id, agent_id, from_principal, priority, state, enqueued_at, routine, steer, own_clock, about, ask_id, word_by, word_root, word_look)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            item.threadId,
            next,
            item.kind,
            item.messageId,
            item.agentId,
            item.from,
            item.priority,
            item.enqueuedAt,
            item.routine ? 1 : 0,
            item.steer ? 1 : 0,
            item.ownClock ? 1 : 0,
            item.about ?? null,
            item.ask ?? null,
            word?.person ?? null,
            word?.root ?? null,
            word?.look ? 1 : 0,
          );
          return { ...item, qseq: next, state: "queued" };
        } catch (e) {
          if (attempt >= 4 || !/unique|constraint/i.test(e instanceof Error ? e.message : "")) throw e;
        }
      }
    },
    peek: (threadId, accept) => queued(threadId).find((r) => !accept || accept(r)) ?? null,
    dequeue(threadId, accept) {
      const next = queued(threadId).find((r) => !accept || accept(r));
      if (!next) return null;
      reach(threadId, next.qseq, "running");
      return { ...next, state: "running" };
    },
    steerable: (threadId, agentId) =>
      queued(threadId)
        .filter((r) => r.steer && r.kind === "message" && r.agentId === agentId)
        .sort((a, b) => a.qseq - b.qseq),
    setState(threadId, qseq, state, stopReason) {
      if (stopReason === undefined) reach(threadId, qseq, state);
      else
        db.run(
          "UPDATE engine_thread_queue SET state = ?, stop_reason = ? WHERE thread_id = ? AND qseq = ?",
          state,
          stopReason,
          threadId,
          qseq,
        );
    },
    fold(threadId, into, qseqs) {
      for (const q of qseqs) {
        relink(threadId, q, into);
        db.run(
          "UPDATE engine_thread_queue SET state = 'consumed', folded_into = ?, seen_at = COALESCE(seen_at, ?) WHERE thread_id = ? AND qseq = ?",
          into,
          now(),
          threadId,
          q,
        );
        // read in a turn that works already: picked up at once
        db.run(
          "UPDATE engine_thread_queue SET picked_at = COALESCE(picked_at, ?) WHERE thread_id = ? AND qseq = ? AND EXISTS (SELECT 1 FROM engine_thread_queue c WHERE c.thread_id = ? AND c.qseq = ? AND c.picked_at IS NOT NULL)",
          now(),
          threadId,
          q,
          threadId,
          into,
        );
      }
    },
    relink,
    touch(threadId, qseq) {
      const at = now();
      db.run(
        "UPDATE engine_thread_queue SET touched = 1, picked_at = COALESCE(picked_at, ?) WHERE thread_id = ? AND qseq = ?",
        at,
        threadId,
        qseq,
      );
      db.run(
        "UPDATE engine_thread_queue SET picked_at = COALESCE(picked_at, ?) WHERE thread_id = ? AND folded_into = ? AND state = 'consumed'",
        at,
        threadId,
        qseq,
      );
    },
    began(threadId, qseq, turnId) {
      db.run("UPDATE engine_thread_queue SET turn_id = ? WHERE thread_id = ? AND qseq = ?", turnId, threadId, qseq);
    },
    about(threadId, qseq, about) {
      db.run("UPDATE engine_thread_queue SET about = ? WHERE thread_id = ? AND qseq = ?", about, threadId, qseq);
    },
    hold(threadId, qseq, until, tell) {
      db.run(
        "UPDATE engine_thread_queue SET state = 'queued', folded_into = NULL, held_until = ?, told_until = COALESCE(?, told_until) WHERE thread_id = ? AND qseq = ?",
        until,
        tell ? until : null,
        threadId,
        qseq,
      );
    },
    cancelQueued(threadId, agentId) {
      const out = queued(threadId).filter((r) => agentId === undefined || r.agentId === agentId);
      for (const r of out)
        db.run("UPDATE engine_thread_queue SET state = 'cancelled' WHERE thread_id = ? AND qseq = ?", threadId, r.qseq);
      return out.map((r) => ({ ...r, state: "cancelled" as const }));
    },
    running: (threadId) =>
      rows(db, `SELECT * FROM engine_thread_queue WHERE thread_id = ? AND state = 'running' ${ORDER}`, threadId).map(
        itemOf,
      ),
    list: (threadId) =>
      rows(db, "SELECT * FROM engine_thread_queue WHERE thread_id = ? ORDER BY qseq ASC", threadId).map(itemOf),
  };
}

// ---- thread lease

function leaseOf(r: Row): LeaseRow {
  return {
    threadId: str(r["thread_id"]),
    holder: str(r["holder"]),
    expiresAt: num(r["expires_at"]),
    turnId: orNull(r["turn_id"]),
  };
}

/** The host closed its database under a turn that was still ending (the daemon stopped): no lease is held any more, and nothing is written. */
export const isClosedDb = (e: unknown): boolean => e instanceof Error && /database is not open/i.test(e.message);
function closedAs<T>(f: () => T, closed: T): T {
  try {
    return f();
  } catch (e) {
    if (isClosedDb(e)) return closed;
    throw e;
  }
}

export function sqlLeases(db: Db, ttlMs: number = LEASE_TTL_MS): LeaseStore {
  ensure(db);
  const store = sqlLeaseStore(db, ttlMs);
  // a lease call after the host closed the database is answered as "not held": a turn still ending as the daemon stops then ends as lease_lost and its worker stops, instead of throwing
  // into nowhere from a timer or a finally (rc.26 tag blocker, 12 Nov). Any other error is thrown as before.
  return {
    acquire: (threadId, holder, now, turnId) => closedAs(() => store.acquire(threadId, holder, now, turnId), null),
    renew: (threadId, holder, now) => closedAs(() => store.renew(threadId, holder, now), false),
    setTurn: (threadId, holder, turnId) => closedAs(() => store.setTurn(threadId, holder, turnId), undefined),
    release: (threadId, holder) => closedAs(() => store.release(threadId, holder), false),
    takeOver: (threadId, holder, from, now) => closedAs(() => store.takeOver(threadId, holder, from, now), null),
    get: (threadId, now) => closedAs(() => store.get(threadId, now), null),
  };
}

function sqlLeaseStore(db: Db, ttlMs: number): LeaseStore {
  const read = (threadId: string): LeaseRow | null => {
    const r = rows(db, "SELECT * FROM engine_thread_lease WHERE thread_id = ?", threadId)[0];
    return r ? leaseOf(r) : null;
  };
  return {
    acquire(threadId, holder, now, turnId = null) {
      // One compare-and-set statement: take the row if it is free, expired, or already ours. A live lease of another holder is left alone.
      db.run(
        `INSERT INTO engine_thread_lease (thread_id, holder, expires_at, turn_id) VALUES (?, ?, ?, ?)
         ON CONFLICT (thread_id) DO UPDATE SET
           holder = excluded.holder,
           expires_at = excluded.expires_at,
           turn_id = CASE WHEN engine_thread_lease.expires_at > ? THEN COALESCE(excluded.turn_id, engine_thread_lease.turn_id) ELSE excluded.turn_id END
         WHERE engine_thread_lease.holder = excluded.holder OR engine_thread_lease.expires_at <= ?`,
        threadId,
        holder,
        now + ttlMs,
        turnId,
        now,
        now,
      );
      const cur = read(threadId);
      return cur && cur.holder === holder ? cur : null;
    },
    renew: (threadId, holder, now) =>
      db.run(
        "UPDATE engine_thread_lease SET expires_at = ? WHERE thread_id = ? AND holder = ?",
        now + ttlMs,
        threadId,
        holder,
      ).changes > 0,
    setTurn(threadId, holder, turnId) {
      db.run("UPDATE engine_thread_lease SET turn_id = ? WHERE thread_id = ? AND holder = ?", turnId, threadId, holder);
    },
    takeOver(threadId, holder, from, now) {
      const took =
        db.run(
          "UPDATE engine_thread_lease SET holder = ?, expires_at = ?, turn_id = NULL WHERE thread_id = ? AND holder = ? AND expires_at > ?",
          holder,
          now + ttlMs,
          threadId,
          from,
          now,
        ).changes > 0;
      return took ? read(threadId) : null;
    },
    release: (threadId, holder) =>
      db.run("DELETE FROM engine_thread_lease WHERE thread_id = ? AND holder = ?", threadId, holder).changes > 0,
    get(threadId, now) {
      const cur = read(threadId);
      return cur && cur.expiresAt > now ? cur : null;
    },
  };
}

// ---- parked tool calls

function waitOf(r: Row): WaitRow {
  const res = orNull(r["resolution"]);
  return {
    taskId: str(r["task_id"]),
    threadId: str(r["thread_id"]),
    turnId: str(r["turn_id"]),
    agentId: str(r["agent_id"]),
    callId: str(r["call_id"]),
    toolName: str(r["tool_name"]),
    asker: str(r["asker"]),
    runId: orNull(r["run_id"]),
    at: num(r["at"]),
    resolution: res === null ? null : (JSON.parse(res) as WaitRow["resolution"]),
    ...(r["cause"] === null || r["cause"] === undefined ? {} : { cause: str(r["cause"]) }),
    wakeQseq: r["wake_qseq"] === null || r["wake_qseq"] === undefined ? null : num(r["wake_qseq"]),
  };
}

export function sqlWaits(db: Db): WaitStore {
  ensure(db);
  return {
    put(w) {
      db.run(
        `INSERT OR REPLACE INTO engine_waits (task_id, thread_id, turn_id, agent_id, call_id, tool_name, asker, run_id, at, resolution, wake_qseq, cause)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        w.taskId,
        w.threadId,
        w.turnId,
        w.agentId,
        w.callId,
        w.toolName,
        w.asker,
        w.runId,
        w.at,
        w.resolution === null ? null : JSON.stringify(w.resolution),
        w.wakeQseq,
        w.cause ?? null,
      );
    },
    get(taskId) {
      const r = rows(db, "SELECT * FROM engine_waits WHERE task_id = ?", taskId)[0];
      return r ? waitOf(r) : null;
    },
    resolve: (taskId, resolution, wakeQseq) => {
      const done =
        db.run(
          "UPDATE engine_waits SET resolution = ?, wake_qseq = ? WHERE task_id = ? AND resolution IS NULL",
          JSON.stringify(resolution),
          wakeQseq,
          taskId,
        ).changes > 0;
      if (done) noteParked(taskId);
      return done;
    },
    forWake(threadId, qseq) {
      const r = rows(db, "SELECT * FROM engine_waits WHERE thread_id = ? AND wake_qseq = ?", threadId, qseq)[0];
      return r ? waitOf(r) : null;
    },
    remove(taskId) {
      noteParked(taskId);
      db.run("DELETE FROM engine_waits WHERE task_id = ?", taskId);
    },
    open: (threadId) =>
      rows(db, "SELECT * FROM engine_waits WHERE thread_id = ? ORDER BY at ASC", threadId).map(waitOf),
  };
}

/** An agent's own notes and lookups: doing these twice changes nothing anyone sees. A shell and a file patch are not here, since either can send. */
const HARMLESS = /^(mcp__vyre__)?(memory|plan|todo|ask|tool_search|update_plan)([._ ]|$)/;

/** The journal of a turn's tool calls in SQL (agent/src/turn-engine/journal.ts). A call is written twice, at its start and at its end, under one key; a week-old row is swept as one is written. */
export function sqlJournal(db: Db, now: () => number): JournalStore {
  ensure(db);
  const KEEP = 86_400_000; // a call is kept until its turn ends; one a dead host left goes with the first tool call 24 hours on, so later on a quiet server
  return {
    put(e) {
      // written before the call is made, and kept after the turn's list is dropped
      if (e.state === "started" && e.safety !== "read" && !HARMLESS.test(e.name)) db.run("INSERT OR IGNORE INTO engine_thread_acted (thread_id, at) VALUES (?, ?)", e.threadId, e.at);
      db.run(
        `INSERT OR REPLACE INTO engine_turn_journal (turn_id, call_id, thread_id, name, input_json, safety, state, summary, own, at, ended_at, call_key, scrubbed)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        e.turnId,
        e.callId,
        e.threadId,
        e.name,
        e.input === undefined ? null : JSON.stringify(e.input),
        e.safety,
        e.state,
        e.summary ?? null,
        e.own ? 1 : 0,
        e.at,
        e.endedAt ?? null,
        e.callKey ?? null,
        e.scrubbed ? 1 : 0,
      );
      // What an agent did is kept a day, and as long as work in its chat waits for a full account. Asked by the chat and not by the turn: a new try copies the list before the queue names it.
      if (e.state === "started")
        db.run(
          `DELETE FROM engine_turn_journal WHERE at < ? AND turn_id NOT LIKE ? AND (turn_id NOT LIKE ? OR at < ?) AND NOT EXISTS (
             SELECT 1 FROM engine_thread_queue q WHERE q.thread_id = engine_turn_journal.thread_id AND q.held_until IS NOT NULL AND q.state IN ('queued', 'running'))`,
          now() - KEEP,
          UNTOLD_LIKE,
          JOB_LIKE,
          now() - JOB_KEPT_MS,
        );
    },
    list(turnId) {
      return (
        db.all("SELECT * FROM engine_turn_journal WHERE turn_id = ? ORDER BY at ASC, call_id ASC", turnId) as Array<
          Record<string, unknown>
        >
      ).map((r) => {
        let input: unknown = null;
        try {
          input = r["input_json"] ? JSON.parse(String(r["input_json"])) : null;
        } catch {
          input = null;
        }
        return {
          threadId: String(r["thread_id"]),
          turnId: String(r["turn_id"]),
          callId: String(r["call_id"]),
          name: String(r["name"]),
          input,
          ...(r["call_key"] ? { callKey: String(r["call_key"]) } : {}),
          ...(Number(r["scrubbed"]) === 1 ? { scrubbed: true } : {}),
          safety: String(r["safety"]) as JournalEntry["safety"],
          state: String(r["state"]) as JournalEntry["state"],
          ...(r["summary"] ? { summary: String(r["summary"]) } : {}),
          ...(Number(r["own"]) === 1 ? { own: true } : {}),
          at: Number(r["at"]),
          ...(r["ended_at"] === null ? {} : { endedAt: Number(r["ended_at"]) }),
        } as JournalEntry;
      });
    },
    drop(turnId) {
      db.run("DELETE FROM engine_turn_journal WHERE turn_id = ?", turnId);
    },
  };
}
