// An agent's money limit holds for it and every helper under it, together (lead, 23 Dec 2026). "The line" is the agent and every maker above it: each of them has its own limit, and what the
// agent spends counts against all of them. Who made whom is noted on each usage row, so the sum stays right when a helper is later thrown away.
import type { EngineCtx } from "../projections.ts";

/** Said to a person who has the question about a used-up limit open. The step under the message follows it (extra/turn-steps.ts). */
export const RAISE_IT = "Raise it in Needs you";

export interface Member {
  id: string;
  name: string;
  ownerId: string;
  dayCostMicros?: number;
  monthCostMicros?: number;
}

/** The agent first, then its makers. A line that cannot be read answers the agent alone, with no limit of its own: the caller decides whether that may pass. */
export async function lineOf(ctx: EngineCtx, agentId: string): Promise<Member[]> {
  const out = (await ctx.call("agents.line", { agentId })) as { line?: Member[] };
  return out.line?.length ? out.line : [{ id: agentId, name: agentId, ownerId: "" }];
}

const ensureTable = (ctx: EngineCtx): void =>
  void ctx.db.run("CREATE TABLE IF NOT EXISTS engine_usage_maker (turn_id TEXT NOT NULL, maker_id TEXT NOT NULL, PRIMARY KEY (turn_id, maker_id))");

export function noteMakers(ctx: EngineCtx, turnId: string, line: readonly Member[]): void {
  ensureTable(ctx);
  for (const m of line.slice(1)) ctx.db.run("INSERT OR IGNORE INTO engine_usage_maker (turn_id, maker_id) VALUES (?, ?)", turnId, m.id);
}

/** What the agent and every helper under it spent since then. */
export function familySpent(ctx: EngineCtx, agentId: string, since: number): number {
  ensureTable(ctx);
  const mine = "at >= ?1 AND (agent_id = ?2 OR turn_id IN (SELECT turn_id FROM engine_usage_maker WHERE maker_id = ?2)";
  const sum = (from: string): number => Number((ctx.db.all(`SELECT COALESCE(SUM(cost_micros), 0) AS cost FROM ${from})`, since, agentId)[0] as { cost?: unknown } | undefined)?.cost ?? 0);
  // a charge with no answer of its own (a hold that ran out) notes its makers under its own id
  return sum(`engine_usage WHERE ${mine}`) + sum(`engine_tool_cost WHERE ${mine} OR id IN (SELECT turn_id FROM engine_usage_maker WHERE maker_id = ?2)`);
}
