// Taken out of a channel is out: the person manages it no more, whoever made it, owns it or was given Manage. Leaving by yourself keeps what you have, so who made a channel can come back to it.
import type { ChannelRec, ChatCtx } from "../projections.ts";
import { askerOf, insertMessage, isMember, threadBy } from "../projections.ts";
import { isTrustedService } from "../../../lib/trust.ts";
import { isGuest } from "./may-read.ts";
import { heirsOf } from "./next-in.ts";
import { nameOf } from "./notify.ts";

/** An owner or admin of the company. Asked about the whole company, because who made or owns one channel manages that channel too. */
export const runsCompany = (ctx: ChatCtx, person: string): boolean =>
  ctx.mayAll?.([person], { perm: null, level: "manage" }, { type: "space", id: ctx.space }) === true;

/** Who has a closed channel when no person takes over: somebody in it who manages it already (the new Lead of its project), else the first in line. */
function nextInside(ctx: ChatCtx, ch: ChannelRec, gone: string): string | undefined {
  const main = ch.visibility === "invite" ? threadBy(ctx.db, ch.mainThread) : null;
  const inside = main ? heirsOf(ctx, main, gone) : [];
  return inside.find((p) => ctx.mayAll?.([p], { perm: null, level: "manage" }, { type: "channel", id: ch.id }) === true) ?? inside[0];
}

/**
 * Somebody takes this person out of the channel: their right to manage it ends first, so a call that fails half way never leaves them out of the list and still in charge. What they owned goes to whoever takes them
 * out. When that is no person of the Space (a project does it, or an agent of its own), a closed channel goes to somebody who is in it, and with nobody left in it, or an open one, the host gives it to the
 * Space's owner, so a channel always has somebody. Who was only lent the right to manage can not
 * take out the person the channel belongs to: that is refused before anything changed. Safe to run again.
 */
export async function endManaging(ctx: ChatCtx, ch: ChannelRec, person: string): Promise<void> {
  const by = askerOf(ctx);
  if (by === person) return;
  const byPerson = by.startsWith("usr_") && !isGuest(ctx, by);
  const inside = byPerson ? undefined : nextInside(ctx, ch, person);
  const heir = byPerson ? by : inside;
  const now = (await ctx.call?.("access.taken_out", {
    resource: { type: "channel", id: ch.id },
    person,
    ...(heir !== undefined ? { heir } : {}),
    ...(isTrustedService(ctx.principal) || runsCompany(ctx, by) ? {} : { notTheOwner: true }),
  })) as { owner?: string } | null | undefined;
  const owner = now?.owner ?? heir;
  if (ch.createdBy !== person || owner === undefined || owner === person) return;
  ctx.db.run("UPDATE chat_channel SET createdBy = ?, updatedAt = ? WHERE id = ?", owner, ctx.now(), ch.id);
  ctx.db.run(
    "UPDATE chat_thread_member SET role = 'owner', updated_at = ? WHERE thread = ? AND principal = ? AND deleted_at IS NULL",
    ctx.now(),
    ch.mainThread,
    owner,
  );
  if (owner === inside) insertMessage(ctx, ch.mainThread, { author: owner, kind: "system", body: `${await nameOf(ctx, owner)} looks after this channel now.` });
}

/** Write down who ended the place this person had here: also when they had left before and are taken out now. */
export function noteLeft(ctx: ChatCtx, thread: string, person: string): void {
  if (isMember(ctx.db, thread, person)) return;
  ctx.db.run(
    `UPDATE chat_thread_member SET "leftBy" = ? WHERE rowid = (SELECT rowid FROM chat_thread_member WHERE "thread" = ? AND "principal" = ? ORDER BY "deleted_at" DESC, rowid DESC LIMIT 1)`,
    askerOf(ctx),
    thread,
    person,
  );
}

/** Somebody who was not in a closed channel let themselves in (who made it and left, or the owner of the company): a line says so to everybody there. */
export async function sayLetIn(ctx: ChatCtx, thread: string, person: string): Promise<void> {
  insertMessage(ctx, thread, { author: person, kind: "system", body: `${await nameOf(ctx, person)} let themselves in.` });
}
