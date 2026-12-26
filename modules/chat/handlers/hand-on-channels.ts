// The channels of a person who is removed from the company go to somebody else. An open one goes to whoever the admin picked. A closed one never lets in somebody from outside this way: it stays among its own people.
import { addMember, channelBy, ensure, insertMessage, threadBy } from "../projections.ts";
import type { ChannelRec, ChatCtx } from "../projections.ts";
import { heirsOf } from "./next-in.ts";
import { nameOf } from "./notify.ts";

const madeBy = (ctx: ChatCtx, person: string): ChannelRec[] =>
  (ctx.db.all("SELECT id FROM chat_channel WHERE createdBy = ? AND archived = 0", person) as { id: string }[]).flatMap(
    (r) => channelBy(ctx.db, r.id) ?? [],
  );

/**
 * Who takes over each closed channel this person made: the one the admin picked when they are in it, else the first in line of the people who are, and with nobody left the owner of the company.
 */
export function closedChannelHeirs(
  ctx: ChatCtx,
  person: string,
  picked: { to: string; owner: string | null },
): Record<string, string> {
  ensure(ctx.db);
  const out: Record<string, string> = {};
  for (const ch of madeBy(ctx, person)) {
    if (ch.visibility !== "invite") continue;
    const main = threadBy(ctx.db, ch.mainThread);
    const inside = main === null ? [] : heirsOf(ctx, main, person);
    const next = inside.includes(picked.to) ? picked.to : (inside[0] ?? picked.owner);
    if (next !== null && next !== person) out[ch.id] = next;
  }
  return out;
}

/** The hand-over itself. A closed channel nobody was named for stays as it is. Safe to run again: what moved is no longer theirs. Answers how many moved. */
export async function handOnChannels(
  ctx: ChatCtx,
  person: string,
  to: string | undefined,
  heirs: Readonly<Record<string, string>> = {},
): Promise<number> {
  ensure(ctx.db);
  let moved = 0;
  for (const ch of madeBy(ctx, person)) {
    const closed = ch.visibility === "invite";
    const next = closed ? heirs[ch.id] : to;
    if (next === undefined) continue;
    const name = closed ? await nameOf(ctx, next) : "";
    const now = ctx.now();
    const role = "UPDATE chat_thread_member SET role = ?, updated_at = ? WHERE thread = ? AND principal = ? AND deleted_at IS NULL";
    addMember(ctx, ch.mainThread, next, "owner");
    ctx.db.run(role, "owner", now, ch.mainThread, next);
    ctx.db.run(role, "member", now, ch.mainThread, person);
    ctx.db.run("UPDATE chat_channel SET createdBy = ?, updatedAt = ? WHERE id = ?", next, now, ch.id);
    if (closed) insertMessage(ctx, ch.mainThread, { author: next, kind: "system", body: `${name} looks after this channel now.` });
    moved++;
  }
  return moved;
}
