// A goal that changed, started or ended while an agent's question to start it is still open: the question is taken back, so nobody says yes to what is no longer true. The agent that asked reads why.
// This is for the person's sake. That an old yes starts nothing is checked where the goal starts (modules/goals/handlers/caps.ts confirm).
import type { GateCtx } from "../projections.ts";
import { holdsWhere } from "../projections.ts";
import { dropHold } from "./approve.ts";

const WHY: Readonly<Record<string, string>> = {
  "goal.updated": "The goal changed after you asked. Ask again if it should still start.",
  "goal.started": "The goal has started already.",
  "goal.resumed": "The goal runs again already.",
  "goal.ended": "The goal has ended.",
};
export const GOAL_EVENTS = Object.keys(WHY);

export async function dropGoalStarts(
  ctx: GateCtx,
  event: { name: string; at: number; payload: Record<string, unknown> },
): Promise<string[]> {
  const why = WHY[event.name];
  const goalId = event.payload["goalId"];
  if (why === undefined || typeof goalId !== "string") return [];
  const dropped: string[] = [];
  for (const h of holdsWhere(ctx.db, "state = 'held' AND cap_name IN ('goals.confirm', 'goals.resume')")) {
    if ((h.input as { goalId?: unknown } | null)?.goalId !== goalId) continue;
    // being answered right now, or asked after the change: that question shows the goal as it is
    if (h.sendingAt !== undefined || h.createdAt > event.at) continue;
    await dropHold(ctx, h, why);
    dropped.push(h.id);
  }
  return dropped;
}
