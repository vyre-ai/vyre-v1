// A send the person said yes to goes out as what they read (lib/pinned-words.ts). The look at Allow comes first and the draft is read for sending later, so it is looked at once more here.
import { asPinnedWords, hasPinnedWords } from "../../../lib/pinned-words.ts";
import { first } from "../projections.ts";
import { draftRead, stampOf } from "./draft-read.ts";
import type { Row } from "../projections.ts";
import type { SendCtx } from "./send.ts";

export const isPinned = (draftId: string): boolean => hasPinnedWords(`draft:${draftId}`);

/** The draft as mail.message.get reads it, or null when nobody pinned it. Call in the same turn the send is composed: the store is read before anything is awaited. */
export function readWords(ctx: SendCtx, draftId: string): (() => Promise<boolean>) | null {
  if (!isPinned(draftId)) return null;
  const seen = draftRead(ctx.db, draftId);
  return async () => asPinnedWords(`draft:${draftId}`, await stampOf(seen));
}

const ROW = ["status", "fromAddress", "toAddresses", "ccAddresses", "subject", "snippet", "body", "sentAt", "contactId", "attachments", "draftedByAgent", "traceId", "rfcMessageId", "updated_at"];
const BODY = ["text", "html", "bcc", "headers"];

/** Call before a send the person said yes to rewrites the draft; what it returns puts the draft back when the provider fails, so the next yes is on the same words. */
export function keepDraft(ctx: SendCtx, draftId: string): (() => void) | null {
  if (!isPinned(draftId)) return null;
  const row: Row | null = first(ctx.db.all(`SELECT * FROM mail_message WHERE id = ? AND status = ?`, draftId, "draft"));
  const body: Row | null = first(ctx.db.all(`SELECT * FROM mail_body WHERE "messageId" = ?`, draftId));
  if (!row || !body) return null;
  const set = (columns: string[]): string => columns.map((c) => `"${c}" = ?`).join(", ");
  return () => {
    // the version moves on, never back: an editor that saw the send must not overwrite without seeing this
    ctx.db.run(`UPDATE mail_message SET ${set([...ROW, "version"])} WHERE id = ?`, ...ROW.map((c) => row[c] ?? null), Number(row["version"]) + 2, draftId);
    ctx.db.run(`DELETE FROM mail_send_tick WHERE id = ?`, draftId); // nothing went, so its place under the daily limit is given back and the next yes can take one
    ctx.db.run(`UPDATE mail_body SET ${set(BODY)} WHERE "messageId" = ?`, ...BODY.map((c) => body[c] ?? null), draftId);
  };
}
