// The Needs you cards of a request for access, made by the server after the ask was written down (request.ts), so the ask itself takes no longer for a thing that is there than for one that is not.
// One card for each person who may decide. A card belongs to that person alone (host/src/gateway/task-home.ts): it names the thing, which the one who asks may not be able to see.
import { raise, storeOf } from "../projections.ts";
import { asRow, plainNote, requestBlock, requestById, strOf, titleOf } from "./request.ts";
import type { AskCtx } from "./request.ts";
import { TERMS } from "../../../lib/words/terms.ts";

/** Makes the cards that are not there yet. Safe to run again: each card has its own key, and the cards stand in the order of the people. */
export async function cardsFor(ctx: AskCtx, event: { payload: Record<string, unknown> }): Promise<void> {
  const row = requestById(ctx, strOf(event.payload["requestId"]) ?? "");
  if (!row || row.state !== "waiting") return;
  const approvers = JSON.parse(row.approvers_json) as string[];
  const have = JSON.parse(row.task_ids_json) as string[];
  if (have.length >= approvers.length) return;
  const store = storeOf(ctx);
  const title = await titleOf(ctx, { type: row.resource_type, id: row.resource_id });
  const threadId = strOf(event.payload["threadId"]),
    agentId = strOf(event.payload["agentId"]);
  const block = requestBlock(row, title, { ...(threadId ? { threadId } : {}), ...(agentId ? { agentId } : {}) });
  const note = plainNote(row);
  const made: string[] = [];
  for (const approver of approvers.slice(have.length)) {
    const out = asRow(
      await ctx.call("tasks.create", {
        kind: "unblock",
        title: `${store.principals.get(row.requester)?.name ?? row.requester} asks for ${row.level} access to ${title}`,
        ...(note ? { summary: note } : {}),
        why: "Someone is waiting on access only you can give.",
        assigned: { kind: "person", id: approver },
        source: { kind: "manual", id: row.id },
        // the actions an unblock task offers (modules/tasks/handlers/state.ts) are resolved and cannot; the card closes through access.requests.approve or decline, which transition it
        blocks: [block],
        // no bare resolve: approving grants, through access.requests.approve
        actions: [{ key: "cannot", label: TERMS.deny.screen, note: "optional" }],
        idempotencyKey: `${row.id}:${approver}`,
      }),
    );
    const taskId = strOf(asRow(out?.["task"])?.["id"]);
    if (!taskId) raise(ctx.trace.traceId, "internal.unexpected", "The task for the request was not created.");
    made.push(taskId);
  }
  ctx.db.run(`UPDATE access_requests SET task_ids_json = ? WHERE id = ?`, JSON.stringify([...have, ...made]), row.id);
}
