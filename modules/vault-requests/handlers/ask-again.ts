// A key asked for again while the first ask still waits: the one request answers, its card is drawn in this chat too, and the admins who may read it by now are asked as well. Each chat and each admin gets
// the reason they were asked with, never one from another chat.
import { TABLE, idsOf, requestById, requestOut } from "../projections.ts";
import type { Ref, RequestRow, VaultReqCtx } from "../projections.ts";
import { askMore } from "./ask-managers.ts";
import { reasonFor, reasonTo, reasonsOf } from "./reason.ts";
import { TERMS } from "../../../lib/words/terms.ts";

/** "Dana_Lawmatics" reads "Dana Lawmatics key needed"; a name that already ends in key is not doubled. */
export function neededTitle(name: string): string {
  const words = name.replace(/_+/g, " ").trim();
  return /\bkey$/i.test(words) ? `${words} needed` : `${words} key needed`;
}

/** The request with the reason this caller may read. */
export const requestFor = (ctx: VaultReqCtx, row: RequestRow): ReturnType<typeof requestOut> => ({ ...requestOut(row), reason: reasonFor(ctx, row) });

const warned = (ctx: VaultReqCtx, what: string, requestId: string, e: unknown): void =>
  ctx.log.warn(`vault request: ${what}`, { requestId, error: e instanceof Error ? e.message : String(e) });

export async function askAgain(
  ctx: VaultReqCtx,
  waiting: RequestRow,
  a: { requester: Ref; asker: string | null; reason: string; managers: () => Promise<string[]> },
): Promise<ReturnType<typeof requestOut>> {
  const asker = ctx.actingFor ?? (a.requester.kind === "person" ? a.requester.id : undefined);
  const threadId = ctx.thread ?? waiting.thread_id ?? undefined;
  const cardWith = (reason: string) => ({
    type: "vault_request",
    v: 1,
    data: {
      requestId: waiting.id,
      name: waiting.name,
      fields: idsOf(waiting.fields_json),
      reason,
      requester: a.requester,
      ...(waiting.for_run ? { forRun: waiting.for_run } : {}),
      ...(waiting.folder_id ? { folderId: waiting.folder_id } : {}),
      ...(threadId ? { threadId } : {}),
      ...(threadId && a.requester.kind === "agent" ? { agentId: a.requester.id } : {}),
      ...(asker ? { asker } : {}),
      state: "waiting",
    },
  });
  const before = idsOf(waiting.managers_json);
  // a connect card has its own way to ask an admin
  const more = waiting.service ? [] : (await a.managers()).filter((p) => !before.includes(p));
  // a refused ask keeps its number, so somebody who was left out before is asked with a new one
  const { asked, taskIds } = await askMore(ctx, more, `${waiting.id}:${ctx.now()}`, {
    kind: "unblock",
    title: neededTitle(waiting.name),
    summary: a.reason,
    why: "Add the key to the Vault and it carries on.",
    ...(threadId ? { notes: { thread: threadId } } : {}),
    source: { kind: "manual", id: waiting.id },
    blocks: [cardWith(a.reason)],
    actions: [{ key: "cannot", label: TERMS.deny.screen, note: "optional" }],
  });
  const reasons = { ...reasonsOf(waiting), [ctx.thread ?? ""]: a.reason };
  for (const p of asked) reasons[p] = a.reason;
  // made for nobody in particular, it now serves this person, who was not there for the first reason
  if (a.asker && !waiting.asker_id && !before.includes(a.asker)) reasons[a.asker] = a.reason;
  ctx.db.run(
    `UPDATE ${TABLE} SET asker_id = ?, thread_id = ?, managers_json = ?, task_ids_json = ?, reasons_json = ? WHERE id = ?`,
    waiting.asker_id ?? a.asker,
    threadId ?? null,
    JSON.stringify([...before, ...asked]),
    JSON.stringify([...idsOf(waiting.task_ids_json), ...taskIds]),
    JSON.stringify(reasons),
    waiting.id,
  );
  if (ctx.thread) {
    try {
      await ctx.call("chat.post", { threadId: ctx.thread, body: "", blocks: [cardWith(a.reason)], idempotencyKey: `${waiting.id}:card:${ctx.thread}` });
    } catch (e) {
      warned(ctx, "the chat card was not posted", waiting.id, e);
    }
    // the tasks' card names the chat the agent carries on in once the key is saved (chatOf): the newest ask's chat, where the person is. The reason on it stays the one that admin was asked with
    for (const [i, taskId] of idsOf(waiting.task_ids_json).entries()) {
      try {
        await ctx.call("tasks.update", { taskId, blocks: [cardWith(before[i] ? reasonTo(waiting, before[i]) : waiting.reason)] });
      } catch (e) {
        warned(ctx, "the task card still names the first chat", waiting.id, e);
      }
    }
  }
  return requestFor(ctx, requestById(ctx, waiting.id)!);
}
