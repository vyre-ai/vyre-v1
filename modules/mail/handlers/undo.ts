// Undo send: a message that waits (mail.send held it for a few seconds, or the sender chose a later time) can be taken back before it leaves. Nothing is sent, the slot it held is given back,
// and what was a draft is a draft again with all its words, so it can be sent after all.
// Only the person who asked for the send, or a person with manage over its mailbox, may undo it; once its time has come it is on its way and the answer says so.
import { fail } from "../../../host/src/routes/errors.ts";
import { first, isId, missing, num, str, strOrNull } from "../projections.ts";
import { recordSentBy, recordTrail } from "./extra/delivery.ts";
import type { SendCtx, SendOut } from "./send.ts";

const QUEUED = "queued-keys";

/** What Undo needs to know about a waiting message: the key of the press that queued it (the sender's own) and of the scheduled call that will come for it. */
export function keepForUndo(ctx: Pick<SendCtx, "db">, messageId: string, pressKey: string, dueKey: string): void {
  ctx.db.run(`DELETE FROM mail_idem WHERE "idemKey" = ? AND kind = ?`, messageId, QUEUED);
  ctx.db.run(
    `INSERT INTO mail_idem ("idemKey", kind, "refId") VALUES (?, ?, ?)`,
    messageId,
    QUEUED,
    JSON.stringify([pressKey, dueKey]),
  );
}

function keysOf(ctx: Pick<SendCtx, "db">, messageId: string): [string, string] | null {
  const kept = first(ctx.db.all(`SELECT "refId" FROM mail_idem WHERE "idemKey" = ? AND kind = ?`, messageId, QUEUED));
  return kept ? (JSON.parse(str(kept, "refId")) as [string, string]) : null;
}

/** The scheduled call that still comes, and a repeat of the press, both answer that it was taken back and send nothing. */
function takeBack(ctx: Pick<SendCtx, "db">, messageId: string, keys: [string, string]): void {
  const answer = JSON.stringify({ messageId, status: "suppressed", suppressed: [], note: "Cancelled before it went out." });
  for (const key of keys) {
    ctx.db.run(`DELETE FROM mail_idem WHERE "idemKey" = ? AND kind = ?`, key, "send");
    ctx.db.run(`INSERT INTO mail_idem ("idemKey", kind, "refId") VALUES (?, ?, ?)`, key, "send", answer);
  }
}

/** The scheduled call for a message that was taken back. The server makes that call, not the sender, so its answer is kept under the plain key and counts only for the message it was left for. */
export function undoneBeforeDue(ctx: Pick<SendCtx, "db">, input: { idempotencyKey: string; draftId?: string }): SendOut | null {
  if (input.draftId === undefined || !input.idempotencyKey.endsWith(":due")) return null;
  const kept = first(ctx.db.all(`SELECT "refId" FROM mail_idem WHERE "idemKey" = ? AND kind = ?`, input.idempotencyKey, "send"));
  const out = kept ? (JSON.parse(str(kept, "refId")) as SendOut) : null;
  return out?.messageId === input.draftId && out.status === "suppressed" ? out : null;
}

const refuse = (ctx: Pick<SendCtx, "trace">, message: string): never => {
  throw fail("validation.precondition_failed", ctx.trace.traceId, { message });
};

export async function sendCancel(
  ctx: SendCtx,
  input: { messageId: string },
): Promise<{ messageId: string; status: "cancelled" }> {
  if (!isId("eml", input.messageId)) throw fail("validation.bad_input", ctx.trace.traceId, { message: "Message id is not valid." });
  const row = first(ctx.db.all(`SELECT * FROM mail_message WHERE id = ? AND deleted_at IS NULL`, input.messageId));
  if (!row) return missing(ctx, "That message is not here.");
  const status = str(row, "status");
  // undoing twice is the same as once
  const keys = keysOf(ctx, input.messageId);
  if (status === "cancelled" || (status === "draft" && keys)) return { messageId: input.messageId, status: "cancelled" };
  if (status !== "queued") return refuse(ctx, "It has already gone out, so it cannot be undone.");
  const now = ctx.now();
  if (now >= num(row, "sentAt")) return refuse(ctx, "The time to undo this has passed. It is on its way.");

  const box = { type: "mailbox", id: str(row, "mailboxId") };
  const by = first(ctx.db.all(`SELECT * FROM mail_sent_by WHERE "messageId" = ?`, input.messageId));
  const asker = (r: typeof by): string | null => (r === null ? null : (r["actingFor"] ?? r["principal"] ?? null)?.toString() ?? null);
  const sender = asker(by);
  const isSender = sender !== null && (sender === ctx.principal.id || sender === ctx.actingFor);
  // a person over the sender: one who manages the mailbox it goes from. An agent is never over anyone.
  const over =
    ctx.principal.kind === "person" && ctx.authorize({ perm: null, level: "manage" }, box).effect === "allow";
  if (!isSender && !over)
    throw fail("permission.no_grant", ctx.trace.traceId, {
      message: "Only the person who sent this, or someone who manages the mailbox, can undo it.",
    });

  // one write decides it: a send that left in the meantime changes no row here, and is told so
  const done = ctx.db.run(
    `UPDATE mail_message SET status = ?, version = ?, updated_at = ? WHERE id = ? AND status = ?`,
    keys ? "draft" : "cancelled", // what was never a draft stays cancelled, which also stops its scheduled call
    num(row, "version") + 1,
    now,
    input.messageId,
    "queued",
  );
  if (done.changes !== 1) return refuse(ctx, "It has already gone out, so it cannot be undone.");
  // the speed-limit slot it held goes back to the Space
  ctx.db.run(`DELETE FROM mail_send_tick WHERE id = ?`, input.messageId);
  recordSentBy(ctx, input.messageId);
  if (keys) {
    takeBack(ctx, input.messageId, keys);
    const agent = strOrNull(row, "draftedByAgent");
    const contact = strOrNull(row, "contactId");
    ctx.emit("mail_draft.saved", `mail_message/${input.messageId}`, {
      draftId: input.messageId,
      mailboxId: str(row, "mailboxId"),
      ...(agent ? { byAgent: agent } : {}),
      ...(contact ? { contactId: contact } : {}),
    });
  }
  recordTrail(ctx, input.messageId, { kind: "cancelled", at: now }, `cancelled|${input.messageId}`);
  ctx.emit("message.send_cancelled", `entity/${input.messageId}`, {
    messageId: input.messageId,
    mailboxId: str(row, "mailboxId"),
    by: ctx.actingFor ?? ctx.principal.id,
  });
  return { messageId: input.messageId, status: "cancelled" };
}
