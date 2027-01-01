// AI spend (spec 3.10, 4.14; ARCH 7.10): caps by scope (Space, person, agent), pause-all, "Raise once or for good", usage by day, person, agent or model,
// and the meter the turn worker calls while a turn runs (engine.turn.record_usage). A turn over a limit is stopped, agent.limit_hit is raised and a
// Needs you card "<agent> hit its daily limit: Raise once or Stop" is created for the person who pays. Money is in micros of a dollar.
import { swarmMeter } from "./swarm.ts";
import { isEngineCall, isHostOwnService } from "../../../lib/trust.ts";
import { actorOf, boundEngine, dayStart, ensure, raise } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";
import { isPlan } from "../turn-cost.ts";
import { cachedZone, moneyOf, monthIn, projectOfThread, spaceZone, toolOf } from "./cost.ts";
import { alone, CAP_FIELD, firstHit, ORDER, periodOf, raiseSize, readCaps, totals, writeCaps } from "./spend-caps.ts";
import type { Caps, LimitKind, Scope } from "./spend-caps.ts";
import { askedAfter, closeCard, limitCard, raisedByCard } from "./spend-card.ts";
import type { RaiseInput } from "./spend-card.ts";
export { spaceMonthCap, spaceMonthRaises } from "./spend-caps.ts";
export { limitCard } from "./spend-card.ts";
export { usageQuery } from "./spend-usage.ts";

type Row = Record<string, unknown>;
const rows = (ctx: EngineCtx, sql: string, ...args: unknown[]): Row[] => ctx.db.all(sql, ...args) as Row[];
const n = (v: unknown): number => Number(v ?? 0);

function scopeKey(ctx: EngineCtx, scope: Scope, scopeId: string | undefined): string {
  if (scope === "space") return "";
  if (scopeId === undefined || scopeId === "") {
    if (scope === "person") return actorOf(ctx);
    raise(ctx, "validation.bad_input", "Name the agent whose spend this is.", { scope });
  }
  return scopeId;
}

/** Whether all AI is paused, by whom and why. */
export function pausedState(ctx: Pick<EngineCtx, "db">): { paused: boolean; by?: string; reason?: string } {
  ensure(ctx.db);
  const r = ctx.db.all("SELECT paused, paused_by, reason FROM engine_spend_state WHERE id = ?", "space")[0] as Row | undefined;
  if (!r || n(r["paused"]) !== 1) return { paused: false };
  return {
    paused: true,
    ...(r["paused_by"] == null ? {} : { by: String(r["paused_by"]) }),
    ...(r["reason"] == null || r["reason"] === "" ? {} : { reason: String(r["reason"]) }),
  };
}

/** True while all AI spend is paused. The turn worker checks it before it starts a turn. */
export function isPaused(ctx: EngineCtx): boolean {
  ensure(ctx.db);
  return pausedState(ctx).paused;
}

// ---- spend.get, caps.set, pause, resume, raise

export function spendGet(
  ctx: EngineCtx,
  input: { scope: Scope; scopeId?: string },
): {
  caps: Caps;
  todayMicros: number;
  monthMicros: number;
  turnsToday: number;
  paused: boolean;
  pausedBy?: string;
} {
  const ownPerson =
    input.scope === "person" && (input.scopeId === undefined || input.scopeId === "" || input.scopeId === actorOf(ctx));
  const manage = { perm: "ai.spend", level: "manage" } as const;
  const managesSpace = ctx.authorize(manage, { type: "space", id: ctx.space }).effect === "allow";
  const managesAgent =
    input.scope === "agent" &&
    !!input.scopeId &&
    ctx.authorize(manage, { type: "agent", id: input.scopeId }).effect === "allow";
  if (!ownPerson && !managesSpace && !managesAgent) {
    raise(
      ctx,
      "permission.no_grant",
      "You can read your own usage and limits. Managing AI spend is required to read this scope.",
      { scope: input.scope },
    );
  }
  ensure(ctx.db);
  const id = scopeKey(ctx, input.scope, input.scopeId);
  const at = ctx.now();
  const today = totals(ctx, input.scope, id, dayStart(at));
  const month = totals(ctx, input.scope, id, monthIn(at, cachedZone(ctx)).from);
  const p = pausedState(ctx);
  return {
    caps: readCaps(ctx, input.scope, id),
    todayMicros: today.cost,
    monthMicros: month.cost,
    turnsToday: today.turns,
    paused: p.paused,
    ...(p.by === undefined ? {} : { pausedBy: p.by }),
  };
}

export function capsSet(ctx: EngineCtx, input: { scope: Scope; scopeId?: string; caps: Caps }): { caps: Caps } {
  ensure(ctx.db);
  const id = scopeKey(ctx, input.scope, input.scopeId);
  const clean: Caps = {};
  for (const limit of ORDER) {
    const field = CAP_FIELD[limit];
    const v = input.caps[field];
    if (v === undefined) continue;
    if (!Number.isInteger(v) || v < 0)
      raise(ctx, "validation.bad_input", `${field} must be a whole number, zero or more.`, { field });
    clean[field] = v;
  }
  // The Space is the ceiling: a person or an agent cap above it would never be reached. Refuse it so the page shows what really applies.
  if (input.scope !== "space") {
    const space = readCaps(ctx, "space", "");
    for (const limit of ORDER) {
      const field = CAP_FIELD[limit];
      const ceiling = space[field],
        v = clean[field];
      if (ceiling !== undefined && v !== undefined && v > ceiling) {
        raise(
          ctx,
          "validation.bad_input",
          `The Space cap for ${field} is ${ceiling}; a ${input.scope} cap cannot exceed it.`,
          { field, ceiling },
        );
      }
    }
  }
  writeCaps(ctx, input.scope, id, clean);
  ctx.emit("spend.caps_changed", input.scope, {
    scope: input.scope,
    ...(id === "" ? {} : { scopeId: id }),
    by: actorOf(ctx),
  });
  return { caps: clean };
}

/** engine.spend.caps.set: a limit that changed is a new limit, so what was asked or answered about the old one (also a Stop) is over. */
export async function setLimits(ctx: EngineCtx, input: { scope: Scope; scopeId?: string; caps: Caps }): Promise<{ caps: Caps }> {
  ensure(ctx.db);
  const scopeId = scopeKey(ctx, input.scope, input.scopeId);
  const before = readCaps(ctx, input.scope, scopeId);
  const out = capsSet(ctx, input);
  await spaceZone(ctx);
  for (const limit of ORDER)
    if (before[CAP_FIELD[limit]] !== out.caps[CAP_FIELD[limit]]) await closeCard(ctx, { scope: input.scope, scopeId, limit }, ctx.now(), "The limit was changed.");
  return out;
}

/** The same for the limits on an agent's own record. The news can come late: a question that was asked after the change is about the new limit, so it stays. */
export async function ownLimitsChanged(ctx: EngineCtx, agentId: string, changedAt: number): Promise<void> {
  await spaceZone(ctx);
  for (const limit of ["day", "month"] as const) {
    const about = { scope: "agent", scopeId: agentId, limit, own: true } as const;
    if (!askedAfter(ctx, about, changedAt)) await closeCard(ctx, about, ctx.now(), "The limit was changed.");
  }
}

export function pauseAll(ctx: EngineCtx, input: { reason?: string }): { paused: boolean } {
  ensure(ctx.db);
  ctx.db.run(
    "INSERT OR REPLACE INTO engine_spend_state (id, paused, paused_by, reason, at) VALUES (?, 1, ?, ?, ?)",
    "space",
    actorOf(ctx),
    input.reason ?? null,
    ctx.now(),
  );
  ctx.emit("spend.paused", actorOf(ctx), {
    by: actorOf(ctx),
    ...(input.reason === undefined ? {} : { reason: input.reason }),
  });
  return { paused: true };
}

export function resumeAll(ctx: EngineCtx, _input: Record<string, never>): { paused: boolean } {
  ensure(ctx.db);
  ctx.db.run(
    "INSERT OR REPLACE INTO engine_spend_state (id, paused, paused_by, reason, at) VALUES (?, 0, NULL, NULL, ?)",
    "space",
    ctx.now(),
  );
  ctx.emit("spend.resumed", actorOf(ctx), { by: actorOf(ctx) });
  return { paused: false };
}

/**
 * Raise a limit. "Once" adds headroom for the current period only; "permanent" changes the cap. Without an amount, the raise is the size of the cap (it doubles).
 * The Needs you card of that limit is closed here, so the next hit opens a fresh one.
 */
export async function raiseLimit(
  ctx: EngineCtx,
  input: { scope: Scope; scopeId?: string; limit: LimitKind; mode: "once" | "permanent"; amountMicros?: number },
): Promise<{ raised: boolean }> {
  const { scope, scopeId, limit, mode, amountMicros } = input;
  return raiseAs(ctx, { scope, ...(scopeId === undefined ? {} : { scopeId }), limit, mode, ...(amountMicros === undefined ? {} : { amountMicros }) }, actorOf(ctx));
}

/** "Raise once" was pressed on a limit's card: the limit really goes up, once, when the person who pressed it may raise it. */
export async function raiseFromCard(ctx: EngineCtx, event: { payload: { taskId: string; movedBy?: { id?: unknown; kind?: unknown } } }): Promise<boolean> {
  const input = await raisedByCard(ctx, event.payload.taskId, event.payload.movedBy ?? {});
  return input !== undefined && (await raiseAs(ctx, input, String(event.payload.movedBy?.id))).raised;
}

async function raiseAs(ctx: EngineCtx, input: RaiseInput, by: string): Promise<{ raised: boolean }> {
  ensure(ctx.db);
  const zone = await spaceZone(ctx);
  const id = scopeKey(ctx, input.scope, input.scopeId);
  const caps = readCaps(ctx, input.scope, id);
  const field = CAP_FIELD[input.limit];
  const current = caps[field];
  if (input.amountMicros !== undefined && (!Number.isInteger(input.amountMicros) || input.amountMicros <= 0))
    raise(ctx, "validation.bad_input", "The amount must be more than zero.", { field: "amountMicros" });
  if (current === undefined && input.amountMicros === undefined)
    raise(ctx, "validation.precondition_failed", "There is no cap to raise.", { limit: input.limit });
  const amount = input.amountMicros ?? raiseSize(input.limit, current ?? 0);
  // an agent with no such limit in Spend can only have the one on its own record: that is the one a manager means
  const own = input.own ?? (input.mode === "once" && input.scope === "agent" && current === undefined ? true : undefined);
  if (input.mode === "permanent") {
    const next: Caps = { ...caps };
    next[field] = input.amountMicros ?? (current ?? 0) + amount;
    writeCaps(ctx, input.scope, id, next);
  } else {
    ctx.db.run(
      "INSERT INTO engine_raises (scope, scope_id, limit_kind, period, amount, by_principal, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      own ? "agent_own" : input.scope,
      id,
      input.limit,
      periodOf(input.limit, ctx.now(), zone),
      amount,
      by,
      ctx.now(),
    );
  }
  await closeCard(ctx, { scope: input.scope, scopeId: id, limit: input.limit, own }, ctx.now());
  ctx.emit("spend.raised", input.scope, {
    scope: input.scope,
    ...(id === "" ? {} : { scopeId: id }),
    limit: input.limit,
    mode: input.mode,
    by: by,
  });
  return { raised: true };
}

// ---- engine.turn.record_usage

export async function recordUsage(
  ctx: EngineCtx,
  input: { turnId: string; tokensIn: number; tokensOut: number; costMicros: number; model?: string; itemId?: string; stepId?: string; projectId?: string | null },
): Promise<{ overLimit?: LimitKind }> {
  ensure(ctx.db);
  for (const [field, v] of [
    ["tokensIn", input.tokensIn],
    ["tokensOut", input.tokensOut],
    ["costMicros", input.costMicros],
  ] as const) {
    if (!Number.isInteger(v) || v < 0)
      raise(ctx, "validation.bad_input", `${field} must be a whole number, zero or more.`, { field });
  }
  // whoever is neither the host nor the engine is refused before the turn is looked up, so the answer says nothing about which turns exist
  if (!isHostOwnService(ctx.principal) && !isEngineCall(ctx))
    raise(ctx, "permission.no_grant", "Only the server records what a turn used.", { reason: "server_only" });
  const engine = boundEngine(ctx);
  const turn = engine.turns().find((t) => t.id === input.turnId);
  if (!turn) raise(ctx, "validation.not_found", "There is no such turn on this host.", { turnId: input.turnId });
  // who may record usage: the host's own services, or the turn's own payer, checked against the stored turn. The step's id and project are the door's stamp, so only the server may send them.
  if (!isHostOwnService(ctx.principal)) {
    // the engine makes this call as the payer; the payer's own call could write any cost, and was refused above
    if (ctx.principal.kind !== "person" || ctx.principal.id !== (turn.paidBy ?? turn.asker))
      raise(ctx, "permission.no_grant", "Only the person this turn is paid by, or the server, records its usage.", { reason: "not_payer" });
    if (input.stepId !== undefined || input.projectId !== undefined)
      raise(ctx, "permission.no_grant", "A step's id and project are the server's to set.", { reason: "server_only" });
  }
  // a turn that has step rows is recorded by them: its turn-end total is the same money and is not added again. A step is recorded once, however often its settle is retried.
  const stepSeen = (q: string, ...a: unknown[]): boolean => rows(ctx, q, ...a).length > 0;
  if (input.stepId === undefined && stepSeen("SELECT 1 AS x FROM engine_step_usage WHERE turn_id = ? LIMIT 1", turn.id)) return {};
  if (input.stepId !== undefined && stepSeen("SELECT 1 AS x FROM engine_step_usage WHERE turn_id = ? AND step_id = ?", turn.id, input.stepId)) return {};
  const at = ctx.now();
  await spaceZone(ctx); // the Space's month for the limits below is read fresh
  // the row names the project and the tool it was spent through; on a plan the money is 0 whatever the caller said (L59). The project is the one the budget door stamped on the step when it has one.
  const account = turn.info?.account;
  const projectId = input.projectId !== undefined ? input.projectId : await projectOfThread(ctx, turn.threadId, turn.asker);
  const money = moneyOf(account, input.costMicros);
  if (input.stepId !== undefined)
    ctx.db.run(
      "INSERT OR IGNORE INTO engine_step_usage (turn_id, step_id, thread_id, agent_id, person_id, project_id, tool, model, tokens_in, tokens_out, cost_micros, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      turn.id,
      input.stepId,
      turn.threadId,
      turn.agentId,
      turn.asker,
      projectId,
      toolOf(account),
      turn.model ?? input.model ?? "unknown",
      input.tokensIn,
      input.tokensOut,
      money,
      at,
    );
  ctx.db.run(
    `INSERT INTO engine_usage (turn_id, thread_id, agent_id, person_id, model, at, tokens_in, tokens_out, cost_micros, project_id, tool) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (turn_id) DO UPDATE SET
       tokens_in = engine_usage.tokens_in + excluded.tokens_in,
       tokens_out = engine_usage.tokens_out + excluded.tokens_out,
       cost_micros = engine_usage.cost_micros + excluded.cost_micros,
       project_id = COALESCE(engine_usage.project_id, excluded.project_id),
       tool = CASE WHEN excluded.cost_micros > 0 OR engine_usage.tool IS NULL THEN excluded.tool ELSE engine_usage.tool END`,
    turn.id,
    turn.threadId,
    turn.agentId,
    turn.asker,
    turn.model ?? input.model ?? "unknown",
    at,
    input.tokensIn,
    input.tokensOut,
    money,
    projectId,
    toolOf(account),
  );
  swarmMeter(ctx);
  // the Vault item this turn ran on, as the turn worker got it from engine.account.resolve; the first one seen for a turn stays
  if (input.itemId !== undefined)
    ctx.db.run("INSERT OR IGNORE INTO engine_usage_item (turn_id, item_id) VALUES (?, ?)", turn.id, input.itemId);
  // this runs as the person who wrote, who may not ask who made an agent: the makers were noted and checked before the answer (agentGate)
  // a step's money was held before it ran, so the next step is refused there and this one ends in peace; work that costs nothing is not stopped by a money limit
  const hit = firstHit(ctx, turn, at, alone(turn.agentId), { skip: input.stepId !== undefined || isPlan(account) ? ["day", "month"] : [] });
  if (!hit) return {};
  // Stop the turn that crossed the line, then tell the person who pays. The card is one per scope, limit and period.
  await engine.stop(turn.threadId, { agentId: turn.agentId, reason: "limit" });
  const taskId = await limitCard(ctx, hit, { agentId: turn.agentId, threadId: turn.threadId, asker: turn.asker }, at);
  ctx.emit("agent.limit_hit", turn.agentId, {
    agentId: turn.agentId,
    threadId: turn.threadId,
    turnId: turn.id,
    limit: hit.limit,
    used: hit.used,
    cap: hit.cap,
    ...(taskId === undefined ? {} : { taskId }),
  });
  return { overLimit: hit.limit };
}

// ---- an automation's AI step turn: it has no turn row, so the pre-check and the usage row are written here

/** The first limit already reached for this agent, the person or the Space, before an automation step asks a model anything. */
export function limitReached(
  ctx: EngineCtx,
  who: { agentId: string; asker: string },
  at: number,
): { scope: Scope; limit: LimitKind } | null {
  ensure(ctx.db);
  const hit = firstHit(ctx, { id: "trn_precheck", agentId: who.agentId, asker: who.asker, startedAt: at }, at, alone(who.agentId), { before: () => 0 });
  return hit ? { scope: hit.scope, limit: hit.limit } : null;
}

/** Count a step turn against the same meters as a chat turn: usage by day, person, agent, model and the Vault item it ran on. */
export function recordStepUsage(
  ctx: EngineCtx,
  u: {
    turnId: string;
    agentId: string;
    asker: string;
    model: string;
    tokensIn: number;
    tokensOut: number;
    itemId?: string;
  },
): void {
  ensure(ctx.db);
  ctx.db.run(
    "INSERT OR IGNORE INTO engine_usage (turn_id, thread_id, agent_id, person_id, model, at, tokens_in, tokens_out, cost_micros) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)",
    u.turnId,
    null,
    u.agentId,
    u.asker,
    u.model,
    ctx.now(),
    u.tokensIn,
    u.tokensOut,
  );
  if (u.itemId !== undefined)
    ctx.db.run("INSERT OR IGNORE INTO engine_usage_item (turn_id, item_id) VALUES (?, ?)", u.turnId, u.itemId);
}
