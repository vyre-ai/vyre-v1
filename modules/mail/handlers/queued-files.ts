// A mail that leaves later (a set time, the sending window, the seconds to undo) carries its files as they were when Send or Allow was pressed.
// Their version and name are kept with the waiting mail. A file that reads differently when the mail comes back keeps the mail here.
import { asPinned, type Pin } from "../../../lib/pinned-files.ts";
import type { SendCtx } from "./send.ts";

const KIND = "queued_files";
const CHANGED = "changed after you said to send it, so it did not leave.";

const look = async (ctx: SendCtx, fileId: string): Promise<Pin> => {
  const got = (await ctx.call("files.get", { fileId })) as { file?: { version?: number; name?: string } } | null;
  return { fileId, version: got?.file?.version as number, name: got?.file?.name as string };
};

/** Note the files of a mail that is about to wait. Returns why it can not wait, when one moved between the look at Allow and now. */
export async function keepFiles(ctx: SendCtx, messageId: string, files: readonly string[]): Promise<string | null> {
  const pins: Pin[] = [];
  for (const fileId of files) {
    const now = await look(ctx, fileId);
    if (!asPinned(fileId, now.version, now.name)) return `An attached file ${CHANGED}`;
    pins.push(now);
  }
  forgetFiles(ctx, messageId);
  if (pins.length) ctx.db.run(`INSERT INTO mail_idem ("idemKey", kind, "refId") VALUES (?, ?, ?)`, messageId, KIND, JSON.stringify(pins));
  return null;
}

/** Forget the marks: the mail left, or was erased (they hold file names). */
export function forgetFiles(ctx: Pick<SendCtx, "db">, messageId: string): void {
  ctx.db.run(`DELETE FROM mail_idem WHERE "idemKey" = ? AND kind = ?`, messageId, KIND);
}

/** The kept marks of a waiting mail, and why it must not leave: a file that is different now, or that can not be read any more. */
export async function filesNow(ctx: SendCtx, messageId: string): Promise<{ pins: Pin[]; changed: string | null }> {
  const kept = ctx.db.all(`SELECT "refId" FROM mail_idem WHERE "idemKey" = ? AND kind = ?`, messageId, KIND)[0] as { refId?: string } | undefined;
  const pins = kept?.refId ? (JSON.parse(kept.refId) as Pin[]) : [];
  for (const p of pins) {
    let now: Pin;
    try {
      now = await look(ctx, p.fileId);
    } catch {
      return { pins, changed: `The attached file "${p.name}" can not be opened any more, so the mail did not leave.` };
    }
    if (now.version !== p.version || now.name !== p.name) return { pins, changed: `The attached file "${p.name}" ${CHANGED}` };
  }
  return { pins, changed: null };
}
