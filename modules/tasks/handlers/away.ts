// A question only one person may answer, while that person is suspended: nobody answers it for them, and it stays theirs, because a suspension can end. Whoever made it and the owner of the Space may
// archive or delete it by their own press, so it never lies there with nobody able to clear it. Somebody who leaves is departures.ts: their questions move on.
import { isTrustedService } from "../../../lib/trust.ts";
import { findTask, raise, visibleTo, whoIs } from "../projections.ts";
import type { Task, TasksCtx } from "../projections.ts";
import { spaceOwner } from "./departures.ts";
import { askableTask, guardOwnAnswer, mayLetGo, PERSON_ONLY } from "./state.ts";

/** Is this caller clearing up after a suspended person? Only for a question they can see: a private one stays private. A server that cannot tell says no. */
async function clearsForAway(ctx: TasksCtx, t: Task): Promise<boolean> {
  const me = ctx.principal;
  if (t.workingNotes[PERSON_ONLY] === undefined || t.assigned.kind !== "person" || !ctx.call) return false;
  if (me.kind !== "person" || (ctx.actingFor !== undefined && ctx.actingFor !== me.id) || me.id === t.assigned.id) return false;
  if (!visibleTo(ctx, t)) return false;
  if (me.id !== t.createdBy && me.id !== (await spaceOwner(ctx))) return false;
  try {
    const r = (await ctx.call("access.principals.get", { principal: { kind: "person", id: t.assigned.id } })) as { principal?: { status?: unknown } } | null;
    return r?.principal?.status === "suspended";
  } catch (e) {
    ctx.log.warn("tasks: could not read whether the person asked is suspended", { taskId: t.id, error: e instanceof Error ? e.message : "error" });
    return false;
  }
}

/** Refuses whoever may not archive or delete this task. It waits for an answer from the server, so the caller reads the task again after it. */
export async function checkLetGo(ctx: TasksCtx, t: Task, refusal: string): Promise<void> {
  if (isTrustedService(whoIs(ctx)) || (await clearsForAway(ctx, t))) return;
  if (!mayLetGo(ctx, t)) raise(ctx, "validation.precondition_failed", refusal, { reason: "wrong_actor" });
  guardOwnAnswer(ctx, t);
}

/** Before anybody is asked for a yes about archiving or deleting (impl.ts askChecks): no yes lets an agent clear a question only one person may answer, so it hears the refusal at once. */
export function askableAway(ctx: TasksCtx, input: { taskId?: unknown; back?: unknown }): void {
  askableTask(ctx, input);
  const t = input.back === true || ctx.principal.kind !== "agent" ? null : findTask(ctx.db, String(input.taskId));
  if (t && visibleTo(ctx, t)) guardOwnAnswer(ctx, t);
}

/** May this caller put it back: whoever may let it go, and whoever cleared it for a suspended person. */
export const mayPutBack = async (ctx: TasksCtx, t: Task): Promise<boolean> => mayLetGo(ctx, t) || (await clearsForAway(ctx, t));
