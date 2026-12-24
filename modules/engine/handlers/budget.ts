// The budget door's four calls into the engine (K9), system-only: what a scope has used this month, what it may spend, the charge for a hold that ran out, and the one ask when a scope is over. The door
// (kernel/src/door/budget.ts, bound in host/src/daemon/budget-source.ts) makes them as the server; a person or an agent never does. The work is in budget-ports.ts.
import { actorOf, raise } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";
import { isBudgetCall } from "../../../lib/trust.ts";
import { asked, charge, limit, used } from "../budget-ports.ts";
import { lastTurnOf, thisMonth } from "./cost.ts";
import type { BudgetScope } from "../budget-ports.ts";
import { limitScope, scopeHit, scopeLimit, scopeUsed } from "./spend-scopes.ts";
import { lineOf, noteMakers } from "./spend-line.ts";

function server(ctx: EngineCtx): void {
  if (!isBudgetCall(ctx as Parameters<typeof isBudgetCall>[0]))
    raise(ctx, "permission.no_grant", "That is for the server, not for a person.", { reason: "system_call" });
}
function scopeOf(ctx: EngineCtx, scope: unknown): BudgetScope {
  if (scope === "space") return "space";
  if (typeof scope === "string" && /^project:\S{1,100}$/.test(scope)) return scope as BudgetScope;
  return raise(ctx, "validation.bad_input", "scope is space, project:<id>, or a limit by name like person:<id>:day.", { field: "scope" });
}

/** What the scope has really spent in the calendar month `atMs` falls in; a project's spend is also the Space's. */
export async function spendUsedCap(ctx: EngineCtx, input: { scope: string; atMs: number; fromMs?: number }): Promise<{ micros: number }> {
  server(ctx);
  const own = limitScope(input.scope);
  if (own) return { micros: await scopeUsed(ctx, own, input.atMs) };
  // the month is the Space's own, the same one the spend screens say "this month" for; `fromMs` replaces it (a project's budget counts from its goal's start, not by month)
  const since = input.fromMs ?? (await thisMonth(ctx, input.atMs)).from;
  return { micros: used(ctx, scopeOf(ctx, input.scope), since) };
}

/** What the Space may spend in a month, or null when it has no budget. A project's budget is the goal's, not the engine's. */
export async function spendLimitCap(ctx: EngineCtx, input: { scope: string; atMs: number }): Promise<{ micros: number | null }> {
  server(ctx);
  const own = limitScope(input.scope);
  if (own) return { micros: await scopeLimit(ctx, own, input.atMs) };
  return { micros: await limit(ctx, scopeOf(ctx, input.scope), input.atMs) };
}

/** A hold that ran out is charged at its ceiling: one cost row on the project, or on the Space when there is none. */
export async function spendChargeCap(ctx: EngineCtx, input: { projectId: string | null; micros: number; threadId?: string; personId?: string; agentId?: string; reason?: string }): Promise<{ recorded: boolean }> {
  server(ctx);
  // the row carries the person and the agent the hold was for: named, else the chat's latest turn's
  const turn = input.threadId ? lastTurnOf(ctx, input.threadId) : undefined;
  const personId = input.personId ?? turn?.asker;
  const agentId = input.agentId ?? turn?.agentId;
  // read first: when the makers can not be read nothing is written, and the hold is tried again
  const makers = agentId?.startsWith("agt_") ? await lineOf(ctx, agentId) : [];
  const got = charge(ctx, input.projectId === null ? "space" : `project:${input.projectId}`, input.micros, input.reason ?? "hold_expired", {
    ...(input.threadId ? { threadId: input.threadId } : {}),
    ...(personId ? { personId } : {}),
    ...(agentId ? { agentId } : {}),
  });
  if (got.id !== undefined) noteMakers(ctx, got.id, makers);
  return { recorded: got.recorded };
}

/** One ask per scope per month when it is over (the limit card). The chat and agent are named when the door knows them. */
export async function spendAskRaiseCap(
  ctx: EngineCtx,
  input: { scope: string; limit: number; used: number; threadId?: string; agentId?: string; asker?: string },
): Promise<{ taskId?: string; line?: string }> {
  server(ctx);
  const turn = input.threadId ? lastTurnOf(ctx, input.threadId) : undefined;
  const at = ctx.now();
  const own = limitScope(input.scope);
  return asked(ctx, own ? await scopeHit(ctx, own, { used: input.used, cap: input.limit, at }) : scopeOf(ctx, input.scope), {
    used: input.used,
    cap: input.limit,
    at,
    // the door knows the person; the agent is the chat's latest turn's
    agentId: input.agentId ?? turn?.agentId ?? "",
    threadId: input.threadId ?? "",
    asker: input.asker ?? turn?.asker ?? actorOf(ctx),
  });
}
