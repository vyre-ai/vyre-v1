// A project's one main chat, and the threads beside it that report back to it (2.0, DESIGN-AGENTS-2.0 parts 3 and 13).
//   joinProject   after project.created: the project channel's own chat is marked as the project's, so what starts from it is one of the project's threads
//   reportDone    a thread that ends leaves one quiet line in the chat it works beside
import { channelBy, ensure, threadBy } from "../projections.ts";
import type { ChatCtx, ThreadRec } from "../projections.ts";
import { maySayItsName, referenceLine } from "./continue.ts";
import { setProjectOf } from "./link.ts";

export interface ProjectCreated {
  projectId?: string;
  recordId?: string;
  channelId?: string;
}

export function joinProject(ctx: ChatCtx, made: ProjectCreated): void {
  if (!made.projectId || !made.recordId || !made.channelId) return;
  ensure(ctx.db);
  const channel = channelBy(ctx.db, made.channelId);
  const main = channel ? threadBy(ctx.db, channel.mainThread) : null;
  // a chat that already belongs to a project keeps it
  if (!main || main.projectId !== undefined) return;
  setProjectOf(ctx, main, { projectId: made.projectId, recordId: made.recordId });
  ctx.emit("thread.updated", main.id, { threadId: main.id, fields: ["projectId", "recordId"] });
}

/** The main chat of a project. */
export function projectMain(db: ChatCtx["db"], projectId: string): ThreadRec | null {
  const row = (
    db.all(
      "SELECT c.mainThread AS id FROM chat_channel c JOIN chat_thread th ON th.id = c.mainThread WHERE th.projectId = ? AND th.deleted_at IS NULL ORDER BY c.createdAt LIMIT 1",
      projectId,
    ) as Array<Record<string, unknown>>
  )[0];
  return row ? threadBy(db, String(row["id"])) : null;
}

/** The chat a thread works beside: the one it carried on from, else its project's main chat. */
function homeOf(ctx: ChatCtx, t: ThreadRec): ThreadRec | null {
  if (t.parentThreadId !== undefined) return threadBy(ctx.db, t.parentThreadId);
  return t.projectId === undefined ? null : projectMain(ctx.db, t.projectId);
}

export function reportDone(ctx: ChatCtx, t: ThreadRec): void {
  // a reply chain, a Run or a task's own chat is not a thread of its own
  if (!t.listed) return;
  const home = homeOf(ctx, t);
  if (!home || home.id === t.id || !maySayItsName(ctx, t, home)) return;
  // the title is outside text and goes in as text
  referenceLine(ctx, home, t.title === undefined ? "A thread is done." : `${t.title} is done.`, { thread: t, lead: "Done" });
}
