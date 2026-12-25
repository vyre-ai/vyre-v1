// One Needs you card for each person who may decide a key request. An agent that read a chat may only hand its words to people who may read that chat: who may not is not asked, and hears nothing of it.
import { asRow, raise, strOf } from "../projections.ts";
import type { VaultReqCtx } from "../projections.ts";

const closedToThem = (e: unknown): boolean =>
  (e as { error?: { details?: { reason?: unknown } } } | null)?.error?.details?.reason === "not_open_to_everyone";

/** Asks each of them. Returns who was asked, with their cards in the same order. Refused, as the task itself is, when not one of them may read what the agent read. The agent is not told who was left out. */
export async function askManagers(
  ctx: VaultReqCtx,
  managers: readonly string[],
  number: string,
  card: Record<string, unknown>,
): Promise<{ asked: string[]; taskIds: string[] }> {
  const asked: string[] = [];
  const taskIds: string[] = [];
  let refused: unknown;
  for (const manager of managers) {
    let made: Record<string, unknown> | null | undefined;
    try {
      made = asRow(await ctx.call("tasks.create", { ...card, assigned: { kind: "person", id: manager }, idempotencyKey: `${number}:${manager}` }));
    } catch (e) {
      if (!closedToThem(e)) throw e;
      refused = e;
      continue;
    }
    const taskId = strOf(asRow(made?.["task"])?.["id"]);
    if (!taskId) raise(ctx.trace.traceId, "internal.unexpected", "The task for the request was not created.");
    asked.push(manager);
    taskIds.push(taskId);
  }
  if (asked.length === 0) throw refused;
  return { asked, taskIds };
}

/** The same for a request that waits already: when none of them may read it, the ones asked before still decide. */
export async function askMore(ctx: VaultReqCtx, managers: readonly string[], number: string, card: Record<string, unknown>): Promise<{ asked: string[]; taskIds: string[] }> {
  if (managers.length === 0) return { asked: [], taskIds: [] };
  try {
    return await askManagers(ctx, managers, number, card);
  } catch (e) {
    if (!closedToThem(e)) throw e;
    return { asked: [], taskIds: [] };
  }
}
