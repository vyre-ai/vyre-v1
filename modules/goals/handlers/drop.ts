// Files a person drops into the chat of a goal are kept in the goal's folder too.
import { asOwner, asPerson } from "../host.ts";
import { getGoal, goalOfThread, note, saveGoal } from "../projections.ts";
import type { GoalsCtx } from "../projections.ts";
import { ensureFolder, tryCall } from "./life.ts";

type Copy = "kept" | "same name" | "refused";
/** One copy into the goal's folder with this person's rights, and why it was not made. */
async function copyInto(as: GoalsCtx, input: { fileId: string; toFolderId: string; idempotencyKey: string }): Promise<Copy> {
  if (!as.call) return "refused";
  try {
    await as.call("files.copy", input);
    return "kept";
  } catch (e) {
    const o = e as { code?: string; error?: { code?: string }; body?: { error?: { code?: string } } } | null;
    return (o?.body?.error?.code ?? o?.error?.code ?? o?.code) === "validation.duplicate" ? "same name" : "refused";
  }
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

export async function onMessage(ctx: GoalsCtx, ev: { payload: Record<string, unknown> }): Promise<string[]> {
  const threadId = str(ev.payload["threadId"]),
    messageId = str(ev.payload["messageId"]);
  const goalId = threadId ? goalOfThread(ctx.db, threadId) : undefined;
  if (!goalId || !messageId) return [];
  const author = ev.payload["author"] as { kind?: string; id?: string } | undefined;
  if (author?.kind !== "person" || !author.id) return [];
  const g = getGoal(ctx.db, goalId);
  if (!g) return [];
  // the server itself may open neither the chat nor the file: both are read as the goal's owner
  const owner = asOwner(ctx, g);
  const m = (
    await tryCall<{ message?: { attachments?: string[] } }>(owner, "chat.message.get", { threadId, messageId })
  )?.message;
  const files = (m?.attachments ?? []).slice(0, 20);
  if (files.length === 0) return [];
  if (!g.folderId) await ensureFolder(ctx, g);
  if (!g.folderId) return [];
  // a message can name a file its writer may not open. The folder is read by everybody who works on the goal, so the writer has to be able to open it too, not only the owner
  // the post was let into the goal's chat already; keeping its file is the goal's own doing, so a helper who may only post there is not asked again
  const writer = asPerson(ctx, author.id, "goals.keep_dropped");
  const toFolderId = g.folderId;
  let closed = 0;
  const n: Record<Copy, number> = { kept: 0, "same name": 0, refused: 0 };
  for (const fileId of files) {
    if (!(await tryCall(writer, "files.get", { fileId }))) {
      closed++;
      continue;
    }
    // one key for each message: the same message handled twice makes one copy, and the same file sent again is looked at anew
    const key = `goal-drop:${g.id}:${toFolderId}:${messageId}:${fileId}`;
    let got = await copyInto(owner, { fileId, toFolderId, idempotencyKey: key });
    // a colleague's own file is closed to the goal's owner: then the colleague puts it there, if they may add files to the folder
    if (got === "refused" && author.id !== g.owner)
      got = await copyInto(writer, { fileId, toFolderId, idempotencyKey: `${key}:${author.id}` });
    n[got]++;
  }
  const many = (k: number): string => `${k} file${k === 1 ? "" : "s"}`;
  const left = (k: number, why: string): void => {
    if (k > 0)
      note(ctx, g.id, "files", `${many(k)} from the goal chat ${k === 1 ? "was" : "were"} left out: ${why}`, messageId);
  };
  if (n.kept > 0) note(ctx, g.id, "files", `Kept ${many(n.kept)} from the goal chat in the goal's folder.`, messageId);
  left(closed, closed === 1 ? "the person who sent it may not open it." : "the person who sent them may not open them.");
  left(n["same name"], "the goal's folder already has a file with that name.");
  left(
    n.refused,
    author.id === g.owner
      ? "Vyre could not copy to the goal's folder."
      : "the goal's owner may not open what was sent, and the person who sent it may not add files to the goal's folder.",
  );
  saveGoal(ctx, g);
  return [g.id];
}
