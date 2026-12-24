// What a legal hold sees of a thread: the thread, the chats above it, its channel, the people in it, and whoever wrote in it and has left since. A hold on one of them keeps what they wrote, so the chat is not deleted for good.
import { heldAmong } from "../../../packages/contracts/src/legal-hold.ts";
import { tryAll } from "../../../lib/erase-agent.ts";
import type { HoldItem } from "../../../packages/contracts/src/legal-hold.ts";
import type { ChatCtx } from "../projections.ts";
import { channelThreads, family } from "./purge.ts";

export function threadHoldItem(ctx: Pick<ChatCtx, "db">, id: string): HoldItem {
  const under = new Set<string>();
  const seen = new Set<string>();
  for (let at: unknown = id; at && !seen.has(String(at)); ) {
    const th = String(at);
    seen.add(th);
    under.add(th);
    const t = tryAll(ctx.db, `SELECT * FROM chat_thread WHERE id = ?`, th)[0];
    for (const v of [t?.["channelId"], t?.["starter"]]) if (v) under.add(String(v));
    for (const c of tryAll(ctx.db, `SELECT id FROM chat_channel WHERE "mainThread" = ?`, th)) under.add(String(c["id"]));
    for (const m of tryAll(ctx.db, `SELECT "principal" FROM chat_thread_member WHERE "thread" = ?`, th))
      under.add(String(m["principal"]));
    for (const m of tryAll(ctx.db, `SELECT DISTINCT "author" FROM chat_message WHERE "thread" = ? AND "author" IS NOT NULL`, th))
      under.add(String(m["author"]));
    at = t?.["parentThreadId"];
  }
  return { id, under: [...under] };
}

/** Is this chat or channel, or anything that goes with it, on legal hold? Governance asks before it erases a person's data, so an erase does not stop half way. */
export async function chatHeld(ctx: ChatCtx, i: { threadId?: string; channelId?: string }): Promise<{ held: boolean }> {
  const ids = i.channelId ? channelThreads(ctx, i.channelId) : i.threadId ? family(ctx, i.threadId) : [];
  const items = [...(i.channelId ? [{ id: i.channelId }] : []), ...ids.map((id) => threadHoldItem(ctx, id))];
  return { held: (await heldAmong(ctx, items)).held.size > 0 };
}
