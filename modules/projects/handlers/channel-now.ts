// Who a project that is being made of a channel is for, read from the channel at the moment the access is given. The server can stop between the first press and the last step, and meanwhile somebody
// closes the channel or takes a person out of it. What was written down at the first press is old by then, and would open the project to people the channel is closed to.
import type { ChannelNow, OldChannels } from "../../../host/src/seams/old-channels.ts";
import { dropMember, membersOf, raise } from "../projections.ts";
import type { ChannelMove, Member, ProjectsCtx } from "../projections.ts";

export const EVERYONE = { kind: "group", id: "grp_everyone" };
type Subject = { kind: string; id: string };
type On = { type: string; id: string };

export interface Hand {
  /** The project, its folder and its record. */
  things: On[];
  record: On;
  share(on: On, to: Subject, level: string): Promise<unknown>;
  unshare(on: On, from: Subject): Promise<unknown>;
  /** The access of everybody who is on the project now. */
  roles(): Promise<void>;
  /** A Personal Space has nobody else to open it to. */
  personal: boolean;
}

function readNow(ctx: ProjectsCtx, channelId: string): ChannelNow {
  const old = (ctx as { oldChannels?: OldChannels }).oldChannels;
  if (!old) raise(ctx, "internal.unavailable", "The channel cannot be read.");
  // a channel that is gone lets nobody in
  return old.now(channelId) ?? { open: false, members: [] };
}

/** Gives the access of a project that is not finished, and answers once it is exactly what the channel has: a change made while this ran is seen before the project counts as finished. */
export async function asTheChannelIs(ctx: ProjectsCtx, projectId: string, move: ChannelMove, hand: Hand): Promise<void> {
  let now = readNow(ctx, move.channelId);
  for (;;) {
    for (const m of membersOf(ctx.db, projectId)) if (leftIt(m, move, now)) await takeOff(ctx, projectId, m, hand);
    await hand.roles();
    if (now.open && !hand.personal) await hand.share(hand.record, EVERYONE, "view");
    else await hand.unshare(hand.record, EVERYONE);
    const after = readNow(ctx, move.channelId);
    if (after.open === now.open && !membersOf(ctx.db, projectId).some((m) => leftIt(m, move, after))) return;
    now = after;
  }
}

/** Its maker leads the project whatever happens to the chat, and a group is never in a chat. */
const leftIt = (m: Member, move: ChannelMove, now: ChannelNow): boolean =>
  m.principal !== move.who && m.kind !== "group" && !now.members.includes(m.principal);

async function takeOff(ctx: ProjectsCtx, projectId: string, m: Member, hand: Hand): Promise<void> {
  // what an earlier try gave goes first: with the row gone nobody would know there is something to take back
  for (const on of hand.things) await hand.unshare(on, { kind: m.kind, id: m.principal });
  dropMember(ctx.db, projectId, m.principal);
}
