// Once, on update: giving somebody a question or a plan as a task used to take the chat's own person out of their chat (the task treated the chat it was asked in as its own).
// They are put back. Evidence, so nobody who left by themselves returns: they went out in the same moment a task of that chat changed hands. Nobody is taken out: who came in that way is only listed in the log.
import { ensure } from "../projections.ts";
import { syncDoor } from "./reach-door.ts";
import type { ChatCtx } from "../projections.ts";

const FLAG =
  'CREATE TABLE IF NOT EXISTS "chat_cleanup_done" ("name" TEXT PRIMARY KEY, "at" INTEGER NOT NULL, "closed" INTEGER NOT NULL)';
const NAME = "task_lockout_v1";
/** The seats moved inside the same call as the hand-over, so the two times are this close. */
const SAME_MOMENT_MS = 5_000;

type Row = Record<string, unknown>;

/** When the tasks of this chat's questions and plans changed hands. A task that cannot be read is no evidence. */
async function handOvers(ctx: ChatCtx, threadId: string): Promise<number[]> {
  const cards = ctx.db.all("SELECT data FROM chat_block WHERE thread = ?", threadId) as Row[];
  const taskIds = new Set<string>();
  for (const c of cards) {
    const id = /"taskId":"([^"]+)"/.exec(String(c["data"] ?? ""))?.[1];
    if (id) taskIds.add(id);
  }
  const at: number[] = [];
  for (const taskId of taskIds) {
    try {
      const r = (await ctx.call!("tasks.history", { taskId, limit: 200 })) as {
        entries?: { at: number; type: string }[];
      };
      for (const e of r.entries ?? []) if (e.type === "assigned") at.push(e.at);
    } catch (e) {
      ctx.log.warn("the history of a chat's task could not be read", {
        threadId,
        taskId,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return at;
}

export async function letBackIn(ctx: ChatCtx): Promise<{ back: number; ran: boolean }> {
  if (!ctx.call) return { back: 0, ran: false };
  ensure(ctx.db);
  ctx.db.run(FLAG);
  if (ctx.db.all('SELECT 1 AS x FROM "chat_cleanup_done" WHERE "name" = ?', NAME).length > 0)
    return { back: 0, ran: false };
  // chats that are not a task's own, with somebody moved in or out: only their questions' history is asked for
  const rows = ctx.db.all(
    "SELECT m.id, m.thread, m.principal, m.role, m.updated_at, m.deleted_at FROM chat_thread_member m JOIN chat_thread t ON t.id = m.thread " +
      "WHERE m.principal LIKE 'usr_%' AND COALESCE(t.scopeType, '') <> 'task' AND EXISTS (SELECT 1 FROM chat_block b WHERE b.thread = m.thread)",
  ) as Row[];
  const times = new Map<string, number[]>();
  let back = 0;
  for (const m of rows) {
    const threadId = String(m["thread"]);
    let at = times.get(threadId);
    if (!at) times.set(threadId, (at = await handOvers(ctx, threadId)));
    const near = (when: unknown): boolean => at.some((t) => Math.abs(Number(when) - t) <= SAME_MOMENT_MS);
    const who = { threadId, personId: String(m["principal"]) };
    if (m["deleted_at"] === null) {
      if (m["role"] !== "owner" && near(m["updated_at"])) ctx.log.warn("somebody is in a chat since a task was given to them", who);
    } else if (m["role"] === "owner" && near(m["deleted_at"])) {
      ctx.db.run(
        "UPDATE chat_thread_member SET deleted_at = NULL, version = version + 1, updated_at = ? WHERE id = ?",
        ctx.now(),
        m["id"],
      );
      ctx.log.warn("the owner of a chat is back in it: a task had taken them out", who);
      // a seat written outside a capability: the door is told here
      await syncDoor(ctx, threadId);
      back += 1;
    }
  }
  ctx.db.run(
    'INSERT OR REPLACE INTO "chat_cleanup_done" ("name", "at", "closed") VALUES (?, ?, ?)',
    NAME,
    ctx.now(),
    back,
  );
  return { back, ran: true };
}
