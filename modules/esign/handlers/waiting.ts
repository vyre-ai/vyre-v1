// esign: a signing mail that still waits (for the morning, or the few seconds to undo) is taken back when its link stops working: the request was cancelled, declined or ran out, the person signed with
// another link, or a reminder made a new one. The host takes it back as whoever it was sent for, so nobody gets a right over mail they did not have.
// @reads ../migrations/0006_esign_waiting_mail.sql

import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { many, num, one, str } from "./send.ts";

/** Takes one waiting mail back as the one it was sent for (mail.send_cancel). */
export type TakeBack = (messageId: string, by: string) => Promise<void>;
let takeBack: TakeBack | null = null;
export const setTakeBack = (f: TakeBack | null): void => {
  takeBack = f;
};

/** Takes back the mails of this request that still wait: all of them, or one signer's. A mail that has just left can not be taken back, and that never stops what the caller does. */
export async function takeBackMails(ctx: Ctx, envelopeId: string, idx?: number): Promise<void> {
  for (const s of many(
    ctx,
    "SELECT idx, wait_mail, wait_by, wait_until FROM esign_vsigner WHERE envelope_id = ? AND wait_mail IS NOT NULL",
    envelopeId,
  )) {
    if (idx !== undefined && num(s.idx) !== idx) continue;
    const mine = ctx.db.run(
      "UPDATE esign_vsigner SET wait_mail = NULL, wait_by = NULL, wait_until = NULL WHERE envelope_id = ? AND idx = ? AND wait_mail = ?",
      envelopeId,
      s.idx,
      s.wait_mail,
    );
    if (mine.changes !== 1 || num(s.wait_until) <= ctx.now() || takeBack === null) continue;
    try {
      await takeBack(str(s.wait_mail), str(s.wait_by));
    } catch (e) {
      ctx.log.warn("esign: a waiting email could not be taken back", { error: e instanceof Error ? e.message : String(e) });
    }
  }
}

/** Remembers the mail that waits for this signer. When the request or their turn ended while the mail was being made, it is taken back at once. */
export async function keepWaiting(
  ctx: Ctx,
  envelopeId: string,
  idx: number,
  sent: { messageId?: string; holdUntil?: number },
): Promise<void> {
  if (sent.messageId === undefined || sent.holdUntil === undefined) return;
  ctx.db.run(
    "UPDATE esign_vsigner SET wait_mail = ?, wait_by = ?, wait_until = ? WHERE envelope_id = ? AND idx = ?",
    sent.messageId,
    ctx.actingFor ?? ctx.principal.id,
    sent.holdUntil,
    envelopeId,
    idx,
  );
  const open = one(
    ctx,
    "SELECT s.idx FROM esign_vsigner s JOIN esign_envelope e ON e.id = s.envelope_id WHERE s.envelope_id = ? AND s.idx = ? AND s.status IN (?, ?) AND e.status IN (?, ?)",
    envelopeId,
    idx,
    "sent",
    "viewed",
    "sent",
    "viewed",
  );
  if (!open) await takeBackMails(ctx, envelopeId, idx);
}
