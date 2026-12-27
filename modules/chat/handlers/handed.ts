// Where work one agent hands to another belongs (chat.handoff).
//   handedTo      the project, reach and people of a thread handed on from this one
//   leftSince     who sits in a half-made one and has left the thread it came from
//   takeOut       somebody's place in a half-made one ends
//   placeHanded   the same for work handed on before the project's main chat knew its project (project-main.ts)
//   inTurn        one at a time for one key; the next starts when the one before is over
import { askerOf, channelBy, membersOf, threadBy, together } from "../projections.ts";
import type { ChatCtx, ThreadRec } from "../projections.ts";
import { chainOf } from "./may-read.ts";
import { leaveThreads } from "./owned.ts";
import { syncDoor } from "./reach-door.ts";
import { noteLeft } from "./taken-out.ts";

/**
 * Where work handed on from this thread belongs. In a project it is a thread of that project, never wider than what it came from: anything narrowed above it keeps it with those people.
 * The main chat of the project is by invitation too, but it is the project's own: who may read a thread under it is still decided by its list of people (may-read.ts).
 * Below any other channel by invitation, a task, a run or a helper others decide who reads it, so it stays out of the lists, as in a chat of its own.
 */
export function handedTo(ctx: ChatCtx, source: ThreadRec): { place: { listed: boolean; projectId?: string; recordId?: string; reach?: "project" | "people" }; seats: string[]; narrowed?: string } {
  const chain = chainOf(ctx, source);
  const home = chain.find((t) => t.projectId !== undefined);
  const elsewhere = chain.some((t) => t.scopeType === "task" || t.kind === "run" || t.kind === "helper");
  const root = chain[chain.length - 1]!;
  const invited = root.channelId !== undefined && root.projectId !== home?.projectId && channelBy(ctx.db, root.channelId)?.visibility === "invite";
  if (home?.projectId === undefined || elsewhere || invited) return { place: { listed: false }, seats: [] };
  const narrowed = chain.find((t) => t.reach === "people");
  return {
    place: { listed: true, projectId: home.projectId, ...(home.recordId === undefined ? {} : { recordId: home.recordId }), reach: narrowed ? "people" : "project" },
    seats: narrowed ? membersOf(ctx.db, narrowed.id).filter((m) => m.startsWith("usr_")) : [],
    ...(narrowed ? { narrowed: narrowed.id } : {}),
  };
}

/** Who the work in a half-made thread is not for any more: they had a place in the thread it came from (`narrowed`), and are not among `now`. Somebody added to the half-made thread itself never had one, and stays. */
export function leftSince(ctx: ChatCtx, halfId: string, narrowed: string | undefined, now: readonly string[]): string[] {
  if (narrowed === undefined) return [];
  return membersOf(ctx.db, halfId).filter(
    (who) =>
      who.startsWith("usr_") &&
      !now.includes(who) &&
      ctx.db.all("SELECT 1 AS x FROM chat_thread_member WHERE thread = ? AND principal = ? LIMIT 1", narrowed, who).length > 0,
  );
}

/** Ends somebody's place in a half-made thread, and what being in it gave them. The door hears of it when the thread's people are let in (seatOrTakeBack). */
export async function takeOut(ctx: ChatCtx, threadId: string, person: string): Promise<void> {
  await leaveThreads(ctx, threadId, person, () => {
    ctx.db.run(
      "UPDATE chat_thread_member SET deleted_at = ?, version = version + 1, updated_at = ? WHERE thread = ? AND principal = ? AND deleted_at IS NULL",
      ctx.now(),
      ctx.now(),
      threadId,
      person,
    );
    noteLeft(ctx, threadId, person);
    return true;
  });
  ctx.emit("channel.member_removed", person, { personId: person, by: askerOf(ctx), threadId });
}

/** Work handed on has the job as its title and as its first message, one hop on. A reply to a message has no title until a person gives it one. */
const HANDED = `t."title" IS NOT NULL AND (SELECT m.depth FROM chat_message m WHERE m.thread = t.id ORDER BY m.threadSeq LIMIT 1) > 0`;

/**
 * A new project's main chat learns its project a moment after both are made. Work handed on from it before that belongs to no project yet, so it is placed when the chat learns it, by the same rule.
 * Only what the whole project's chat may read: anything for some people stays as it is. Run again it changes nothing, so a stop half way is made good.
 */
export async function placeHanded(ctx: ChatCtx, mainId: string): Promise<void> {
  const above = [mainId];
  for (let id = above.shift(); id !== undefined; id = above.shift()) {
    const rows = ctx.db.all(
      `SELECT t.id, (t."kind" = 'thread' AND t."scopeType" IS NULL AND ${HANDED}) AS handed FROM chat_thread t WHERE t."parentThreadId" = ? AND t.deleted_at IS NULL ORDER BY t.id`,
      id,
    ) as { id: string; handed: number }[];
    for (const row of rows) {
      above.push(row.id);
      if (row.handed !== 1) continue;
      const t = threadBy(ctx.db, row.id);
      const source = threadBy(ctx.db, id);
      if (t === null || source === null) continue;
      const { place } = handedTo(ctx, source);
      if (t.projectId === undefined && place.listed && place.reach === "project")
        together(ctx, () => {
          ctx.db.run(
            "UPDATE chat_thread SET listed = 1, projectId = ?, recordId = ?, reach = 'project', version = version + 1, updated_at = ? WHERE id = ?",
            place.projectId,
            place.recordId ?? null,
            ctx.now(),
            t.id,
          );
          ctx.emit("thread.updated", t.id, { threadId: t.id, fields: ["listed", "projectId", "recordId"] });
        });
      await syncDoor(ctx, t.id);
    }
  }
}

const turns = new Map<string, Promise<unknown>>();
export async function inTurn<T>(key: string, run: () => Promise<T>): Promise<T> {
  for (let before = turns.get(key); before !== undefined; before = turns.get(key)) await Promise.allSettled([before]);
  const mine = run();
  turns.set(key, mine);
  try {
    return await mine;
  } finally {
    turns.delete(key);
  }
}
