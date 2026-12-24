// The ports the budget door (kernel/src/door/budget.ts, K9) reads and writes through, as the engine gives them: what a scope has spent, what it may spend, one ask when it runs over, and the charge for a
// hold that ran out. A scope is the Space or one project ("project:<id>"). Spend is real money only: keys and paid tools, never a plan (zero is not counted).
import { chargeScope, monthIn, spaceZone, spendUsed } from "./handlers/cost.ts";
import { raise } from "./projections.ts";
import { spaceMonthCap, spaceMonthRaises } from "./handlers/spend-caps.ts";
import type { Hit } from "./handlers/spend-caps.ts";
import { limitCard, limitLine } from "./handlers/spend-card.ts";
import type { EngineCtx } from "./projections.ts";

export type BudgetScope = "space" | `project:${string}`;

/** The start of the month `at` falls in, in UTC: the period every budget counts over when the Space has no time zone. The door uses the Space's own zone (handlers/cost.ts thisMonth). */
export const periodStart = (at: number): number => monthIn(at, "UTC").from;

/** What the scope has spent since `since`, keys and paid tools together; a project's spend is also the Space's. */
export const used = (ctx: EngineCtx, scope: BudgetScope, since: number): number => spendUsed(ctx, scope, since);

/**
 * The monthly budget of the scope in micros, or null when it has none. The Space's is the setting engine.space_budget (dollars, 0 is none), or the lasting cap a person raised it to if that is more, plus
 * what was raised once for this month: so Raise once and Raise for good on the ask card lift the door. A project has no budget of its own in the engine.
 */
export async function limit(ctx: EngineCtx, scope: BudgetScope, at: number = ctx.now()): Promise<number | null> {
  if (scope !== "space") return null;
  // fail closed: a setting that cannot be read is an error, never "no budget", so the door refuses the step. Only a real value of none (0) is none.
  if (!ctx.call) raise(ctx, "internal.unavailable", "The Space budget cannot be read right now.");
  const got = (await ctx.call!("settings.get", { key: "engine.space_budget" })) as { row?: { value?: unknown; source?: unknown } } | undefined;
  const value = got?.row?.value;
  if (value === undefined || value === null) raise(ctx, "internal.unavailable", "The Space budget cannot be read right now.");
  const dollars = Number(value);
  if (!Number.isFinite(dollars) || dollars < 0) raise(ctx, "internal.unavailable", "The Space budget is not a number.");
  await spaceZone(ctx); // the month of a raise is the Space's own
  // the shipped default ($100) is what a Space has when it set nothing: it applies only when no person has set a budget and none has raised a lasting cap, so a person's own lower lasting cap still binds and a raise still lifts it
  const lasting = spaceMonthCap(ctx) ?? 0;
  const own = got?.row?.source !== "default";
  const base = Math.max(own && dollars > 0 ? Math.round(dollars * 1_000_000) : !own && lasting === 0 && dollars > 0 ? Math.round(dollars * 1_000_000) : 0, lasting);
  return base > 0 ? base + spaceMonthRaises(ctx, at) : null;
}

/** One ask per limit and period: the same Needs you card for every limit. Returns the card's task id and the sentence for the person whose answer did not come. */
export async function asked(
  ctx: EngineCtx,
  scope: BudgetScope | Hit,
  o: { used: number; cap: number; at: number; agentId: string; threadId: string; asker: string },
): Promise<{ taskId?: string; line?: string }> {
  await spaceZone(ctx);
  // the Space budget is a setting and not a cap row, so the card raises by the budget's own size
  const hit = typeof scope === "string" ? { scope: scope === "space" ? "space" : "project", scopeId: scope === "space" ? "" : scope.slice("project:".length), limit: "month", used: o.used, cap: o.cap, raiseBy: o.cap } as Hit : scope;
  const taskId = await limitCard(ctx, hit, { agentId: o.agentId, threadId: o.threadId, asker: o.asker }, o.at);
  return { ...(taskId === undefined ? {} : { taskId }), ...(typeof scope === "string" && scope !== "space" ? {} : { line: await limitLine(ctx, hit, o.asker) }) };
}

/** A hold that ran out is charged at its ceiling: one cost row on the scope, named by the reason. */
export const charge = (ctx: EngineCtx, scope: BudgetScope, micros: number, reason: string, o: { threadId?: string; personId?: string; agentId?: string } = {}): { recorded: boolean; id?: string } =>
  chargeScope(ctx, { scope, micros, reason, ...(o.threadId ? { threadId: o.threadId } : {}), ...(o.personId ? { personId: o.personId } : {}), ...(o.agentId ? { agentId: o.agentId } : {}) });
