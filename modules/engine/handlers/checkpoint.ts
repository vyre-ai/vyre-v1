// The checkpoint of a turn (lib/stuck-rule.ts TURN_CEILINGS, DESIGN-engine-2 part 6): every turn has a ceiling of model steps and tokens, even when nobody set a spend cap. At it the turn is parked as a
// paused turn with its session kept. Two things make that safe:
//   the ask      one question goes to the person the turn runs for: "<agent> stopped to ask: keep going?". It is a question, not an effect, so it has no Gate. Its answer resumes the paused turn
//                (runs.node.control resume, the same Continue the tile has). It is urgent only when the turn was spending money.
//   the rule     a person sets the ceiling for the Space or for one project, or removes it (checkpoint.set). An agent can never change it: the capability is not an agent tool, an agent's call is held
//                for a person at the Gate (the same act as raising a spend limit), and the handler refuses a call that is not a person's. Unset, the default stands.
import { mintId } from "../../../lib/ids.ts";
import { turnCeiling } from "../../../lib/stuck-rule.ts";
import { actorOf, raise } from "../projections.ts";
import { CARRY_ON } from "./brake-ask.ts";
import type { Db, EngineCtx } from "../projections.ts";

export type RuleScope = "space" | "project";
export interface Rule {
  /** Model steps in one turn; absent: the default. */
  steps?: number;
  /** Tokens in one turn; absent: the default. */
  tokens?: number;
  /** No ceiling at all. */
  off?: boolean;
}
export interface Effective extends Rule {
  /** What applies: the project's rule, else the Space's, else the default. */
  from: "default" | "space" | "project";
  steps: number;
  tokens: number;
  off: boolean;
}

type Row = Record<string, unknown>;

function ensureRules(ctx: EngineCtx): void {
  try {
    ctx.db.all("SELECT scope FROM engine_checkpoint_rules WHERE scope = ?", "probe");
  } catch {
    ctx.db.run(
      "CREATE TABLE IF NOT EXISTS engine_checkpoint_rules (scope TEXT NOT NULL, scope_id TEXT NOT NULL, steps INTEGER, tokens INTEGER, off INTEGER NOT NULL, by_person TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (scope, scope_id))",
    );
  }
}

function ruleOf(ctx: EngineCtx, scope: RuleScope, scopeId: string): Rule | undefined {
  const r = (ctx.db.all("SELECT steps, tokens, off FROM engine_checkpoint_rules WHERE scope = ? AND scope_id = ?", scope, scopeId) as Row[])[0];
  if (!r) return undefined;
  return {
    ...(r["steps"] === null || r["steps"] === undefined ? {} : { steps: Number(r["steps"]) }),
    ...(r["tokens"] === null || r["tokens"] === undefined ? {} : { tokens: Number(r["tokens"]) }),
    ...(Number(r["off"]) === 1 ? { off: true } : {}),
  };
}

/** The ceiling that applies to a chat: the rule of its project, else the Space's, else the default for the model. */
export async function effectiveCeiling(ctx: EngineCtx, threadId: string | undefined, model = ""): Promise<Effective> {
  ensureRules(ctx);
  const base = turnCeiling(model);
  let project: string | undefined;
  if (threadId && ctx.call) {
    try {
      const got = (await ctx.call("threads.get", { threadId })) as { thread?: { scopeType?: string; scopeId?: string } };
      if (got.thread?.scopeType === "project" && got.thread.scopeId) project = got.thread.scopeId;
    } catch { // standard-ok: best effort by design: what failed is already handled, the comment says how
      /* a chat that cannot be read has no project: the Space's rule stands */
    }
  }
  const pick = (scope: RuleScope, id: string): Effective | undefined => {
    const r = ruleOf(ctx, scope, id);
    return r ? { ...r, from: scope, steps: r.steps ?? base.steps, tokens: r.tokens ?? base.tokens, off: r.off === true } : undefined;
  };
  return (project ? pick("project", project) : undefined) ?? pick("space", "") ?? { from: "default", steps: base.steps, tokens: base.tokens, off: false };
}

export async function checkpointGet(ctx: EngineCtx, input: { threadId?: string; model?: string }): Promise<Effective> {
  return effectiveCeiling(ctx, input.threadId, input.model ?? "");
}

export const MIN_STEPS = 10;
export const MIN_TOKENS = 10_000;

export function checkpointSet(
  ctx: EngineCtx,
  input: { scope: RuleScope; scopeId?: string; steps?: number | null; tokens?: number | null; off?: boolean; clear?: boolean },
): { saved: boolean } {
  // a person's rule: an agent's call is held at the Gate for a person, and is refused here as well
  if (ctx.principal.kind !== "person")
    raise(ctx, "permission.no_grant", "Only a person sets how long an agent may work before it stops to ask.", { reason: "person_only" });
  ensureRules(ctx);
  const scopeId = input.scope === "space" ? "" : (input.scopeId ?? "");
  if (input.scope === "project" && scopeId === "") raise(ctx, "validation.bad_input", "Name the project this rule is for.", { scope: input.scope });
  if (input.clear === true) {
    ctx.db.run("DELETE FROM engine_checkpoint_rules WHERE scope = ? AND scope_id = ?", input.scope, scopeId);
  } else {
    const whole = (v: number | null | undefined, min: number, what: string): number | null => {
      if (v === undefined || v === null) return null;
      if (!Number.isInteger(v) || v < min) raise(ctx, "validation.bad_input", `${what} is a whole number of at least ${min}.`, { what });
      return v;
    };
    ctx.db.run(
      "INSERT OR REPLACE INTO engine_checkpoint_rules (scope, scope_id, steps, tokens, off, by_person, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      input.scope,
      scopeId,
      whole(input.steps, MIN_STEPS, "Steps"),
      whole(input.tokens, MIN_TOKENS, "Tokens"),
      input.off === true ? 1 : 0,
      actorOf(ctx),
      ctx.now(),
    );
  }
  ctx.emit("checkpoint.rule_changed", input.scope, { scope: input.scope, ...(scopeId === "" ? {} : { scopeId }), by: actorOf(ctx), removed: input.clear === true });
  return { saved: true };
}

// ---- the ask ----

type Call = (cap: string, input: unknown, as?: string) => Promise<unknown>;

/** A question the engine asked because a turn reached its ceiling. Only a task in this table can resume a turn: nothing a task says about itself does. */
export interface Ask {
  taskId: string;
  threadId: string;
  agentId: string;
  /** The Run node of the parked turn: what the person's Continue resumes. Empty when the turn had no node. */
  nodeId: string;
  /** The parked turn's own place in the queue: with no node, this is what is resumed, and nothing else. */
  qseq: number;
  /** The person the question was put to: the only one whose answer counts. */
  asker: string;
}

function ensureAsks(db: Db): void {
  try {
    db.all("SELECT task_id, qseq FROM engine_checkpoint_asks WHERE task_id = ?", "probe");
  } catch {
    db.run(
      "CREATE TABLE IF NOT EXISTS engine_checkpoint_asks (task_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, agent_id TEXT NOT NULL, node_id TEXT NOT NULL, qseq INTEGER NOT NULL, asker TEXT NOT NULL, at INTEGER NOT NULL)",
    );
  }
}
export function rememberAsk(db: Db, a: Ask, now: number): void {
  ensureAsks(db);
  db.run("INSERT OR REPLACE INTO engine_checkpoint_asks (task_id, thread_id, agent_id, node_id, qseq, asker, at) VALUES (?, ?, ?, ?, ?, ?, ?)", a.taskId, a.threadId, a.agentId, a.nodeId, Math.trunc(a.qseq), a.asker, now);
}
export function findAsk(db: Db, taskId: string): Ask | undefined {
  ensureAsks(db);
  const r = (db.all("SELECT task_id, thread_id, agent_id, node_id, qseq, asker FROM engine_checkpoint_asks WHERE task_id = ?", taskId) as Row[])[0];
  return r ? { taskId: String(r["task_id"]), threadId: String(r["thread_id"]), agentId: String(r["agent_id"]), nodeId: String(r["node_id"]), qseq: Number(r["qseq"]), asker: String(r["asker"]) } : undefined;
}
/** The ask goes with the chat it was about. */
export function forgetAsks(db: Db, threadId: string): void {
  ensureAsks(db);
  db.run("DELETE FROM engine_checkpoint_asks WHERE thread_id = ?", threadId);
}

/**
 * One question to the person the turn runs for. Asked once per turn (its idempotency key is the turn's id), assigned to them, in the chat's own group of asks, and recorded in the engine's own
 * table by its task id: that record, never anything in the task, is what lets its answer continue the turn. Urgent only when the turn was spending money (a key that pays per token).
 */
export async function raiseCheckpointAsk(
  call: Call,
  turn: { id: string; threadId: string; agentId: string; asker: string; qseq: number; tokensIn: number; tokensOut: number; info?: { account?: { kind?: string } } },
  agentName: string,
  nodeId: string | undefined,
  remember: (a: Ask) => void,
): Promise<void> {
  const spending = turn.info?.account?.kind === "api_key" && turn.tokensIn + turn.tokensOut > 0;
  const made = (await call(
    "tasks.create",
    {
      kind: "answer",
      title: `${agentName} stopped to ask: keep going?`,
      summary: `${agentName} has worked a long time on this and stopped at its limit for one turn. Nothing is lost: it goes on from where it stopped.`,
      why: "A turn that runs this long may be going the wrong way. Press Continue to let it go on, or leave it and it stays stopped.",
      assigned: { kind: "person", id: turn.asker },
      source: { kind: "chat", id: turn.threadId },
      priority: spending ? "urgent" : "normal",
      actions: [{ key: "answer", label: "Continue" }],
      // not a key an agent can know: one that was guessed would let an agent make the task first, and the person would never see the question
      // the note says this is the engine's own question; only the engine may write it (tasks.create refuses it from anyone else), and the engine's table, not the note, is what binds the answer
      notes: { "engine.checkpoint.ask": turn.id },
      idempotencyKey: `checkpoint:${turn.id}:${mintId("b")}`,
    },
  )) as { task?: { id?: unknown } } | undefined;
  const taskId = made?.task?.id;
  // a turn with no node is recorded too: its question resumes that one queue row (qseq)
  if (typeof taskId === "string") remember({ taskId, threadId: turn.threadId, agentId: turn.agentId, nodeId: nodeId ?? "", qseq: turn.qseq, asker: turn.asker });
}

/**
 * A task was finished: when it is one of the engine's own checkpoint asks (found by its id in the engine's table), and the person it was put to is the one who finished it, the parked turn is
 * continued as that person through its own node (runs.node.control resume), or, a turn that had no node, by its own queue row alone. Nothing else resumes from here: not a task that only says it is one, not a turn paused for a spend limit.
 */
export async function resumeOnAnswer(
  call: Call,
  event: { payload: { taskId?: unknown; to?: unknown } },
  find: (taskId: string) => Ask | undefined,
  /** Wake a stopped agent once more (brake-ask.ts). */
  carryOn?: (ask: Ask) => Promise<boolean>,
): Promise<boolean> {
  if (event.payload.to !== "done" || typeof event.payload.taskId !== "string") return false;
  const ask = find(event.payload.taskId);
  // the person it was put to, and only a person: an ask to anything else continues nothing
  if (!ask || !ask.asker.startsWith("usr_")) return false;
  const history = (await call("tasks.history", { taskId: ask.taskId }, ask.asker).catch(() => null)) as { entries?: Array<{ type: string; by: string }> } | null;
  const finished = history?.entries?.find((e) => e.type === "transitioned:done" || e.type === "completed");
  if (!finished || finished.by !== ask.asker) return false;
  try {
    if (ask.nodeId === CARRY_ON) return (await carryOn?.(ask)) ?? false;
    // through its node as the person; with no node, the one queue row of that turn, as the server, and never a limit's hold (engine.resume_paused with a queue number lifts none)
    if (ask.nodeId !== "") await call("runs.node.control", { runId: ask.nodeId, action: "resume" }, ask.asker);
    else await call("engine.resume_paused", { threadId: ask.threadId, agentId: ask.agentId, qseq: ask.qseq });
    return true;
  } catch {
    // the turn was already continued from its tile, or stopped: the answer has nothing left to do
    return false;
  }
}
