// The question a person reads before an agent's delete for good, and when not to ask it at all.
import { raise } from "../projections.ts";
import type { GateCtx } from "../projections.ts";

/** Everything that goes, and that nothing brings it back. */
export const erasedWith = (name: string | undefined): string =>
  `Allow deletes ${name ?? "this agent"}, its memory, its private chats, its computer and files, its routines and its access. It cannot be undone.`;

/** The line for a thread that has read text from outside which no message of a person has cleared since, else "". */
export function outsideRead(ctx: GateCtx, threadId: string | undefined): string {
  if (!threadId) return "";
  const row = ctx.db.all("SELECT 1 AS x FROM gate_taint WHERE thread_id = ? AND cleared_at IS NULL", threadId);
  return row.length > 0 ? "The agent had read text from outside before asking." : "";
}

/** Nobody is asked for a yes that could delete nothing: the person must own the agent or manage access in the Space (modules/agents deleteForGood checks the same again). */
export async function refuseUselessErase(ctx: GateCtx, input: unknown, person: string): Promise<void> {
  const agentId = (input as { agentId?: unknown } | null)?.agentId;
  const read = ctx.readAs;
  if (typeof agentId !== "string" || !read) return; // nothing to look with: ask, the handler still protects
  const look = <T>(cap: string, what: unknown): Promise<T | null> =>
    read({ principal: { kind: "person", id: person } }, cap, what).then((r) => r as T, () => null);
  // an agent in Trash says itself whether this person may delete it; one still in use is read by its owner
  const trash = await look<{ agents: Array<{ agentId: string; canDelete: boolean }> }>("agents.trash.list", {});
  const gone = trash?.agents.find((a) => a.agentId === agentId);
  if (gone?.canDelete) return;
  if (!gone) {
    const a = await look<{ ownerId?: string }>("agents.share_class", { agentId });
    if (a?.ownerId === person) return;
    if (a && ctx.mayAll?.([person], { perm: "access.manage", level: "manage" }, { type: "space", id: ctx.space }) === true) return;
  }
  // one answer for "no such agent" and "not theirs": it says nothing about an agent the person may not see
  raise(ctx, "validation.not_found", "There is no such agent that the person you act for can delete, so nobody was asked.");
}
