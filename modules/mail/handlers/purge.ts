// Erase one mail message for good (governance erase; P-CC_39): the message row with its subject, snippet and body, the body table, the attachment blobs, the links to a contact and conversation, the
// send-log rows that name its recipients, and its conversation entry in the inbox.
// DECISION: mail_seen keeps the provider id of an erased message (no content) so the next sync does not bring it back. The copy at the provider (Gmail, Outlook, IMAP) is theirs and is not touched.
// DECISION: a draft's attachment is a Files file the person owns; it is not deleted here (governance finds files on their own). An ingested attachment is a blob this module stored; it goes.
import { leaving } from "../../../host/src/seams/answer-kept.ts";
import { ensure, first, str, strOrNull } from "../projections.ts";
import type { MailCtx } from "../projections.ts";
import { readAttachments } from "./extra/messages.ts";
import { askHeld, heldAmong, onHold } from "../../../packages/contracts/src/legal-hold.ts";

const codeOf = (e: unknown): string => (e as { error?: { code?: string } } | null)?.error?.code ?? "";

/** Is this message on legal hold: itself, the person it is with, whoever's mailbox it is in, or anyone in its conversation? Asked by its own erase, and by governance before it erases a person's data. */
export async function messageHeld(ctx: MailCtx, input: { messageId: string }): Promise<{ held: boolean }> {
  ensure(ctx);
  const row = first(ctx.db.all(`SELECT * FROM mail_message WHERE id = ?`, input.messageId));
  if (!row) return { held: false };
  const link = first(ctx.db.all(`SELECT "contactId" FROM mail_link WHERE "messageId" = ?`, input.messageId));
  const box = first(ctx.db.all(`SELECT "ownerId" FROM mail_mailbox WHERE id = ?`, str(row, "mailboxId")));
  const under = [strOrNull(row, "contactId"), strOrNull(link, "contactId"), strOrNull(box, "ownerId")].filter(
    (x): x is string => x !== null,
  );
  if ((await heldAmong(ctx, [{ id: input.messageId, under }])).held.size > 0) return { held: true };
  return { held: await askHeld(ctx, "inbox.held", { refId: input.messageId }) };
}

export async function messageErase(ctx: MailCtx, input: { messageId: string; idempotencyKey: string }) {
  ensure(ctx);
  const row = first(ctx.db.all(`SELECT * FROM mail_message WHERE id = ?`, input.messageId));
  if (!row) return { erased: false };
  const id = str(row, "id");
  if ((await messageHeld(ctx, { messageId: id })).held) onHold(ctx, "message"); // before an attachment goes: that cannot come back
  const blobs = (ctx as { blobs?: { delete(id: string): Promise<boolean> } }).blobs;
  for (const a of readAttachments(row["attachments"])) if (a.blobId && blobs) await blobs.delete(a.blobId);
  try {
    await ctx.call("inbox.item.erase", { refId: id, idempotencyKey: `mail-erase:${id}` });
  } catch (e) {
    if (codeOf(e) !== "validation.not_found" && codeOf(e) !== "permission.not_found") throw e;
  }
  leaving([id]);
  const rfc = str(row, "rfcMessageId");
  if (rfc) ctx.db.run(`DELETE FROM mail_rfc WHERE "rfcMessageId" = ?`, rfc);
  ctx.db.run(`DELETE FROM mail_body WHERE "messageId" = ?`, id);
  ctx.db.run(`DELETE FROM mail_link WHERE "messageId" = ?`, id);
  ctx.db.run(`DELETE FROM mail_link_box WHERE "messageId" = ?`, id);
  try {
    ctx.db.run(`DELETE FROM mail_idem WHERE "refId" = ?`, id);
    ctx.db.run(`DELETE FROM mail_idem WHERE "idemKey" = ? AND kind = ?`, id, "queued_files"); // its file names
  } catch (e) {
    if (!/no (such )?table/i.test(e instanceof Error ? e.message : String(e))) throw e;
  }
  ctx.db.run(`DELETE FROM mail_message WHERE id = ?`, id);
  ctx.emit("mail.message_erased", `entity/${id}`, { messageId: id });
  return { erased: true };
}
