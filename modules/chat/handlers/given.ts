// threads.given_to: the chats of a project one person was given by name. Their role in the project does not hold these, so they stay when the role ends, like a file somebody shared with them.
// Whoever ends the role is told (projects.members.remove). A chat the asker may not read is left out and not counted, as in every list.
import { askerOf, ensure, isMember, raise, threadBy } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { asPerson, canSpeak, givenByName, peopleIn } from "./may-read.ts";

type Row = Record<string, unknown>;
/** The person who may take others out of a chat: its owner. */
const ownerOf = (ctx: ChatCtx, threadId: string): string | undefined => {
  const r = ctx.db.all(
    "SELECT principal FROM chat_thread_member WHERE thread = ? AND role = 'owner' AND deleted_at IS NULL ORDER BY rowid LIMIT 1",
    threadId,
  ) as Row[];
  return r[0] === undefined ? undefined : String(r[0]["principal"]);
};

export async function givenTo(ctx: ChatCtx, input: { projectId: string; personId: string }) {
  ensure(ctx.db);
  if (!input.personId.startsWith("usr_")) raise(ctx, "validation.bad_input", "That is not a person.", { personId: input.personId });
  const rows = ctx.db.all(
    `SELECT t.id AS id FROM chat_thread t JOIN chat_thread_member m ON m.thread = t.id AND m.principal = ? AND m.deleted_at IS NULL
      WHERE t.projectId = ? AND t.kind = 'chat' AND t.listed = 1 AND t.foldedInto IS NULL AND t.deleted_at IS NULL ORDER BY t.createdAt DESC, t.id DESC`,
    input.personId,
    input.projectId,
  ) as Row[];
  const chats: Record<string, unknown>[] = [];
  const asker = askerOf(ctx);
  const them = asPerson(ctx, input.personId); // a seat in a thread is no way in when the chat above it is closed to them, so the one rule is asked about the person too
  for (const r of rows) {
    const t = threadBy(ctx.db, String(r["id"]));
    if (!t || !isMember(ctx.db, t.id, input.personId) || !givenByName(ctx, t, input.personId) || !canSpeak(ctx, t) || !canSpeak(them, t)) continue;
    const owner = ownerOf(ctx, t.id);
    chats.push({
      threadId: t.id,
      ...(t.title !== undefined ? { title: t.title } : {}),
      ...(owner !== undefined ? { ownerId: owner } : {}),
      youMayRemove: (asker === input.personId || owner === asker) && peopleIn(ctx, t).length > 1, // as threads.members.remove has it: anybody leaves, the owner takes others out, and a chat keeps one person
    });
  }
  return { chats };
}
