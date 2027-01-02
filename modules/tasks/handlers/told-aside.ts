// "Drop that card": the one time an agent sets a waiting card aside. Only its own ask, waiting on the person it works for, and only in a turn that person's own typed message began
// or joined, sent after the card came up (the server says so, engine.turn.asked_by; nothing the agent sends counts). Setting aside is not a yes and not a no, and one press brings the card back.
import { ownerAsked } from "../../../lib/owner-asked.ts";
import { actionableSlot, isRequest } from "../projections.ts";
import type { Task, TasksCtx } from "../projections.ts";

/** What an agent hears when it reaches for its own card without that. */
export const NOT_TOLD = "Set a card aside only when the person asks you to, in their own message, after the card came up. It stays waiting for them. Go on with other work, or ask them.";

/** Is this the agent's own waiting card? */
export function ownCard(ctx: TasksCtx, t: Task): boolean {
  if (ctx.principal.kind !== "agent" || !isRequest(t.kind)) return false;
  return t.createdBy === ctx.principal.id || (t.source?.kind === "gate" && t.workingNotes["gate.asked_by"] === ctx.principal.id);
}

export async function toldToSetAside(ctx: TasksCtx, t: Task): Promise<boolean> {
  const slot = actionableSlot(t.state);
  const holder = slot ? t[slot] : undefined;
  if (!ownCard(ctx, t) || holder?.kind !== "person") return false;
  const asked = await ownerAsked(ctx, holder.id);
  return asked !== undefined && asked.at > t.createdAt;
}
