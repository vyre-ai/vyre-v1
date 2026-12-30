// Who put a chat in its folder. Only a person\x27s own act is kept: it is what lends the folder to the agents of that chat (kernel Req.lent), so it is never written for an agent.
import type { ChatCtx, Db } from "../projections.ts";

/** The person acting by their own hand (Ctx.byHand). */
const byHand = (ctx: ChatCtx): string | null => (ctx.byHand === true ? ctx.principal.id : null);

/** Called for every change of a chat's folder; `undefined` is no change. A person's own choice is recorded. Any other change, taking the chat out included, forgets what was chosen. */
export function keepFolderBy(ctx: ChatCtx, threadId: string, folderId: string | null | undefined): void {
  if (folderId === undefined) return;
  const person = byHand(ctx);
  if (!person || folderId === null) {
    ctx.db.run("DELETE FROM chat_folder_by WHERE thread = ? AND folder IS NOT ?", threadId, folderId);
    return;
  }
  ctx.db.run(
    "INSERT INTO chat_folder_by (thread, folder, person) VALUES (?, ?, ?) ON CONFLICT(thread) DO UPDATE SET folder = excluded.folder, person = excluded.person",
    threadId,
    folderId,
    person,
  );
}

/** A copy of a chat stays in the same folder. It is lent only when the person copying is the one who chose that folder. */
export function carryFolderBy(ctx: ChatCtx, from: string, to: string): void {
  const person = byHand(ctx);
  if (!person) return;
  ctx.db.run("INSERT OR IGNORE INTO chat_folder_by (thread, folder, person) SELECT ?, folder, person FROM chat_folder_by WHERE thread = ? AND person = ?", to, from, person);
}
