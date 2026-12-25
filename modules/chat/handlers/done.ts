// Done and reopened (2.0 threads and data, slice T5). A thread is done when a person says so, or when an agent says its work is done; it opens again when anyone writes in it, or a person reopens it.
// closedHow says which: only a person's own close is "person", so an agent can never leave a mark that reads as a person's choice.
import { oneLine } from "../../../lib/clean-mail.ts";
import { reportDone } from "./project-main.ts";
import { raise } from "../projections.ts";
import type { ChatCtx, ThreadRec } from "../projections.ts";

export type Closing = "person" | "work_done";
export type Reopening = "person" | "write" | "wake";

/** What a close means from this caller: a person closes as a person, an agent can only say its work is done. */
export function closingBy(ctx: ChatCtx, asked: Closing | undefined): Closing {
  const person = ctx.principal.kind === "person";
  if (asked === "person" && !person)
    raise(ctx, "validation.bad_input", "Only a person closes a thread as their own choice. An agent says the work is done.");
  return asked ?? (person ? "person" : "work_done");
}

/** `result`: what came out, in a line. It stays on the thread, for those who may open it; the line in the chat beside it names the thread and does not repeat it. */
export function markDone(ctx: ChatCtx, t: ThreadRec, how: Closing, result?: string): void {
  ctx.db.run(
    "UPDATE chat_thread SET closedAt = ?, closedBy = ?, closedHow = ?, result = ?, version = version + 1, updated_at = ? WHERE id = ?",
    ctx.now(),
    ctx.principal.id,
    how,
    (result && oneLine(result).replace(/\s+/g, " ").trim()) || null,
    ctx.now(),
    t.id,
  );
  ctx.emit("thread.closed", t.id, { threadId: t.id, by: ctx.principal.id, how });
  reportDone(ctx, t);
}

/** Open a done thread again and say who did it. A thread that is not done is left as it is. */
export function reopenThread(ctx: ChatCtx, t: ThreadRec, by: Reopening): void {
  if (t.closedAt === undefined) return;
  ctx.db.run(
    "UPDATE chat_thread SET closedAt = NULL, closedBy = NULL, closedHow = NULL, result = NULL, version = version + 1, updated_at = ? WHERE id = ?",
    ctx.now(),
    t.id,
  );
  ctx.emit("thread.reopened", t.id, { threadId: t.id, by });
}
