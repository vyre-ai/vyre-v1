// Erase the conversation entries of one message, text or call (governance erase; P-CC_39). inbox_item keeps a preview, a subject and the participants of what it indexes, so erasing the message in mail
// or telephony without this would leave its words here. The conversation keeps only what the items that remain still say.
// DECISION: a conversation left with no items is deleted with its match task and undo rows: it holds only the sender's address and name, the words of the person the erase is about. A new message opens a new one. Erasing an item that has no entry answers `erased: false`.
import { leaving } from "../../../host/src/seams/answer-kept.ts";
import { conversationsShowing, ensure, first, itemsOf, rowsOf, str, strOrNull } from "../projections.ts";
import type { InboxCtx } from "../projections.ts";
import { noteErased } from "../state.ts";
import { refresh } from "./match.ts";
import { heldAmong, onHold } from "../../../packages/contracts/src/legal-hold.ts";

/** Is what the inbox keeps of this message, text or call on legal hold: by the person the conversation is with, whoever has the conversation, or anyone else in it? Mail and telephony ask before they delete. */
export async function itemHeld(ctx: InboxCtx, input: { refId: string }): Promise<{ held: boolean }> {
  ensure(ctx);
  const under = new Set<string>();
  for (const r of rowsOf(ctx.db.all(`SELECT * FROM inbox_item WHERE "refId" = ?`, input.refId))) {
    const conv = first(ctx.db.all(`SELECT * FROM inbox_conversation WHERE id = ?`, str(r, "conversationId")));
    for (const x of [strOrNull(conv, "contactId"), strOrNull(conv, "ownerId")]) if (x) under.add(x);
    for (const p of rowsOf(ctx.db.all(`SELECT "contactId" FROM inbox_party WHERE "itemId" = ?`, str(r, "id"))))
      under.add(str(p, "contactId"));
  }
  return { held: (await heldAmong(ctx, [{ id: input.refId, under: [...under] }])).held.size > 0 };
}

export async function itemErase(ctx: InboxCtx, input: { refId: string; idempotencyKey: string }) {
  ensure(ctx);
  const rows = rowsOf(ctx.db.all(`SELECT * FROM inbox_item WHERE "refId" = ?`, input.refId));
  if (rows.length === 0) return { erased: false };
  if ((await itemHeld(ctx, input)).held) onHold(ctx, "message");
  const conversations = [
    ...new Set([
      ...rows.map((r) => str(r, "conversationId")),
      ...conversationsShowing(
        ctx,
        rows.map((r) => str(r, "id")),
      ),
    ]),
  ];
  for (const r of rows) {
    ctx.db.run(`DELETE FROM inbox_item WHERE id = ?`, str(r, "id"));
    ctx.db.run(`DELETE FROM inbox_party WHERE "itemId" = ?`, str(r, "id"));
  }
  for (const id of conversations) {
    const conv = first(ctx.db.all(`SELECT * FROM inbox_conversation WHERE id = ?`, id));
    if (conv && itemsOf(ctx, conv).length) {
      refresh(ctx, id);
      await noteErased(ctx, id, false);
      continue;
    }
    leaving([id]);
    ctx.db.run(`DELETE FROM inbox_match_task WHERE "conversationId" = ?`, id);
    ctx.db.run(`DELETE FROM inbox_undo WHERE "sourceId" = ?`, id);
    ctx.db.run(`DELETE FROM inbox_undo WHERE "targetId" = ?`, id);
    ctx.db.run(`DELETE FROM inbox_conversation WHERE id = ?`, id);
    await noteErased(ctx, id, true);
  }
  ctx.emit("inbox.item_erased", `entity/${input.refId}`, { refId: input.refId, removed: rows.length });
  return { erased: true };
}
