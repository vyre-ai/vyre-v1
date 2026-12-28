// A fresh start of a Space's agents, the chat half of the printout: every chat, channel and message goes, so these are plain counts. Reads only, and says nothing of what any of them holds.
import { heldAmong } from "../../../packages/contracts/src/legal-hold.ts";
import { ensure } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { threadHoldItem } from "./holds.ts";
import { channelErase, channelThreads, family, threadErase } from "./purge.ts";
interface Db {
  all(sql: string, ...a: unknown[]): unknown[];
}

export function freshStartChat(ctx: { db: Db }): { chats: number; channels: number; messages: number } {
  const count = (from: string): number =>
    (ctx.db.all(`SELECT COUNT(*) AS n FROM ${from}`) as { n: number }[])[0]!.n;
  return {
    chats: count(`chat_thread WHERE "channelId" IS NULL`),
    channels: count("chat_channel"),
    messages: count("chat_message"),
  };
}

/** The chats and channels made up to `before` that are still here. A thread that goes with another is not named. */
function waiting(ctx: ChatCtx, before: number): { channels: string[]; threads: string[] } {
  ensure(ctx.db);
  const rows = (sql: string): string[] => (ctx.db.all(sql, before) as { id: string }[]).map((r) => r.id);
  const channels = rows(`SELECT id FROM chat_channel WHERE IFNULL("createdAt", 0) <= ? ORDER BY id`);
  // a thread goes with what it hangs under; one whose channel or parent is gone goes by itself
  const threads = rows(
    `SELECT id FROM chat_thread t WHERE IFNULL("createdAt", 0) <= ?
     AND NOT EXISTS (SELECT 1 FROM chat_channel c WHERE c.id = t."channelId" OR c."mainThread" = t.id)
     AND NOT EXISTS (SELECT 1 FROM chat_thread p WHERE p.id = t."parentThreadId") ORDER BY id`,
  );
  return { channels, threads };
}

/** How many still wait, for the owner who looks while it runs. Only counts: the call that clears stays closed to a call that only looks. */
export function freshStartChatsLeft(ctx: ChatCtx, i: { before: number }): { left: number } {
  const { channels, threads } = waiting(ctx, i.before);
  return { left: channels.length + threads.length };
}

const PER_PASS = 20;
/**
 * The chats and channels made up to `before` go for good, by the same erase a person's own delete uses, some at a time: `left` says how many wait, `ids` which went, so the event log can be cleared of them.
 * One that can not go now waits for the next pass and does not hold up the others. `dry` takes nothing: it says whether something is on legal hold, and the `ids` of all that would go.
 */
export async function freshStartClearChats(
  ctx: ChatCtx,
  i: { before: number; dry?: boolean },
): Promise<{ held: boolean; ids: string[]; left: number }> {
  const { channels, threads } = waiting(ctx, i.before);
  if (i.dry === true) {
    const items = [
      ...channels.map((id) => ({ id })),
      ...[...channels.flatMap((c) => channelThreads(ctx, c)), ...threads.flatMap((t) => family(ctx, t))].map((id) => threadHoldItem(ctx, id)),
    ];
    return { held: (await heldAmong(ctx, items)).held.size > 0, ids: [...new Set(items.map((x) => x.id))], left: channels.length + threads.length };
  }
  const ids: string[] = [];
  const todo = [...channels.map((id) => ({ id, channel: true })), ...threads.map((id) => ({ id, channel: false }))];
  let gone = 0;
  for (const t of todo) {
    if (gone === PER_PASS) break;
    const its = t.channel ? [t.id, ...channelThreads(ctx, t.id)] : family(ctx, t.id);
    const idempotencyKey = `fresh-start:${t.id}`;
    try {
      if (t.channel) await channelErase(ctx, { channelId: t.id, idempotencyKey });
      else await threadErase(ctx, { threadId: t.id, idempotencyKey });
    } catch (e) {
      // refused before anything of it went: it waits. Half gone is the whole pass's failure
      if (ctx.db.all(`SELECT 1 FROM ${t.channel ? "chat_channel" : "chat_thread"} WHERE id = ?`, t.id).length === 0) throw e;
      ctx.log?.warn("chat: one chat could not go with the fresh start yet, it is tried again", { id: t.id });
      continue;
    }
    ids.push(...its);
    gone++;
  }
  return { held: false, ids, left: todo.length - gone };
}
