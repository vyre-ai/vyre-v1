// The Space's first channel, #vyre, is gone (Ivan, 25 Dec 2026: projects replace channels). New Spaces get none and nobody is put in one.
//   channels.home        which channel it was: #vyre, or an older Space's #general, while it is still there
//   channels.home_join   system: answers a join that was half done under an older release
//   chat.home_channel    the periodic job that puts an empty one away; one that people wrote in becomes a project (modules/projects/handlers/move-channels.ts)
import { HOME_CHANNEL, LEGACY_HOME } from "../../../lib/first-channel.ts";
import { isSystemCall } from "../../../lib/trust.ts";
import { channelByName, ensure, raise } from "../projections.ts";
import type { ChannelRec, ChatCtx } from "../projections.ts";

/** #vyre, else an older Space's #general, else none. */
export function homeChannel(ctx: Pick<ChatCtx, "db">): { channel: ChannelRec; legacy: boolean } | null {
  const vyre = channelByName(ctx.db, HOME_CHANNEL);
  if (vyre) return { channel: vyre, legacy: false };
  const general = channelByName(ctx.db, LEGACY_HOME);
  return general ? { channel: general, legacy: true } : null;
}

/** How long an empty first channel is left alone, so one somebody makes today is not taken from under them. */
const SETTLED_MS = 86_400_000;

/** The first channels nobody ever wrote in: Vyre made them, not a person. One with a message in it, even a deleted one, is not among them. */
const UNUSED_FIRST = `FROM chat_channel c WHERE c.nameKey IN (?, ?) AND c.recordId IS NULL
  AND NOT EXISTS (SELECT 1 FROM chat_thread t JOIN chat_message m ON m.thread = t.id WHERE t.id = c.mainThread OR t.channelId = c.id)`;

/** The main chats of those channels, for the lists of chats: an empty one is not listed, and comes back with its first message. */
export function unusedFirstThreads(ctx: Pick<ChatCtx, "db">): Set<string> {
  const rows = ctx.db.all(`SELECT c.mainThread AS thread ${UNUSED_FIRST}`, HOME_CHANNEL, LEGACY_HOME) as { thread: string }[];
  return new Set(rows.map((r) => r.thread));
}

/** Put such a channel away. Archived, never erased: an admin can bring it back. The others are left for the move to projects. */
export function putAwayEmptyHome(ctx: ChatCtx): number {
  ensure(ctx.db);
  const empty = ctx.db.all(
    `SELECT c.id AS id ${UNUSED_FIRST} AND c.archived = 0 AND c.createdAt < ?`,
    HOME_CHANNEL,
    LEGACY_HOME,
    ctx.now() - SETTLED_MS,
  ) as { id: string }[];
  for (const { id } of empty) {
    ctx.db.run("UPDATE chat_channel SET archived = 1, updatedAt = ? WHERE id = ?", ctx.now(), id);
    ctx.emit("channel.archived", id, { channelId: id });
  }
  return empty.length;
}

/** Which channel is the Space's first one, so the invite sheet can tick it and Console can offer to rename #general. */
export async function channelsHome(ctx: ChatCtx, _input: Record<string, never>) {
  ensure(ctx.db);
  const h = homeChannel(ctx);
  if (!h) return { channel: null };
  return {
    channel: { channelId: h.channel.id, name: h.channel.name, mainThreadId: h.channel.mainThread, legacy: h.legacy },
  };
}

/** The join step of a release that still had a first channel. A join that was half done then finishes here and puts nobody anywhere. */
export async function channelsHomeJoin(ctx: ChatCtx, _input: { personId: string }) {
  if (!isSystemCall({ depth: ctx.depth ?? 0, principal: ctx.principal, forwarded: ctx.forwarded }))
    raise(ctx, "permission.role_lacks_permission", "This is the join step, not a direct call.");
  return { channelId: null, added: false };
}
