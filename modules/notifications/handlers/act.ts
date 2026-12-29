// notifications.act: press one of a notification's own buttons without opening it (the lock screen and the banner). Only the buttons that decide a request at its source are done here, through tasks.act as the person:
// Allow approves and Don't allow rejects. Every other button (Answer, Open, Reply, Start) needs words or a screen, so it is refused with a plain line and the notification stays as it was.
// Allow on a hold is a press only for an ordinary act (send, post, signature_send, delete, agent_erase, approve) whose scope is not money, keys or code. Authority, install, admit, access, an unknown act and a missing one are refused too ("Open it to decide."): the person reads what they approve. Don't allow is always one press, because refusing spends and exposes nothing.
// A person presses it, never an agent or a service, and the buttons come from the notification's own row, never from the caller.
import { meOf, raise, rowOf } from "../projections.ts";
import type { NotifCtx } from "../projections.ts";
import { holdKinds } from "./hold.ts";
import { decisionOf } from "../../../lib/words/terms.ts";

/** What a decision does to the request. */
const DECIDES = { allow: "approve", deny: "reject" } as const;

export async function act(
  ctx: NotifCtx,
  input: { id: string; action: string },
): Promise<{ done: boolean; action: string }> {
  if (ctx.principal.kind !== "person") raise(ctx, "permission.role_lacks_permission", "Only a person presses a button on their own notification.");
  const me = meOf(ctx);
  const raw = ctx.db.all(
    "SELECT * FROM notifications_items WHERE id = ? AND person = ? AND deleted_at IS NULL",
    input.id,
    me,
  )[0] as Record<string, unknown> | undefined;
  // another person's notification is the same answer as one that is not there
  if (!raw) raise(ctx, "validation.not_found", "That notification does not exist or is not yours.");
  const row = rowOf(raw);
  // the word pressed and the word on the row may be from before and after the word changed: the same decision is the same button
  const pressed = input.action.trim().toLowerCase();
  const meant = decisionOf(input.action);
  const button = row.actions.find((a) => a.label.toLowerCase() === pressed || (meant !== undefined && decisionOf(a.label) === meant));
  if (!button) raise(ctx, "validation.bad_input", "That notification has no button with that name.");
  const decision = decisionOf(button.label);
  const verb = decision && DECIDES[decision];
  if (verb === undefined || button.cap !== "tasks.act" || row.subject?.type !== "task")
    raise(ctx, "validation.precondition_failed", `${button.label} needs more than a press. Open the notification to do it.`);
  if (!ctx.call) raise(ctx, "internal.unavailable", "Tasks are not available just now.");
  if (verb === "approve") {
    // not knowing what is held is not "ordinary": the closed choice is to open it
    const kinds = await holdKinds(ctx);
    const hold = kinds?.get(row.subject.id);
    if (kinds === undefined || (hold !== undefined && !hold.press))
      raise(ctx, "validation.precondition_failed", "Open it to decide.", { reason: "open_to_decide", ...(hold ? { holdKind: hold.kind } : {}) });
  }
  await ctx.call("tasks.act", { taskId: row.subject.id, action: verb });
  ctx.db.run(
    "UPDATE notifications_items SET seen_at = COALESCE(seen_at, ?), updated_at = ?, version = version + 1 WHERE id = ?",
    ctx.now(),
    ctx.now(),
    row.id,
  );
  return { done: true, action: button.label };
}
