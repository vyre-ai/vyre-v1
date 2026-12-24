// A guest opens a channel only with access of their own on it (they are not of the Space), so whoever adds one to a channel gives them that access in the same act, at the level picked. An invite does this for itself
// (modules/members/handlers/invite.ts), at the level it was made with, so the server adding the person it invited gives nothing here. guest-out.ts takes it back when they are out.
import { isTrustedService } from "../../../lib/trust.ts";
import { isMember } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { isGuest } from "./may-read.ts";

/** The label on access given by adding a guest to this channel. */
export const channelSource = (channelId: string): string => `channel:${channelId}`;

/** Run before they go on the list: a caller who may not share the channel is refused, and nobody is on a list of something they cannot open. True when this person is a guest. */
export async function letGuestIn(
  ctx: ChatCtx,
  at: { channelId: string; mainThread: string },
  person: string,
  level: string | undefined,
): Promise<boolean> {
  if (!isGuest(ctx, person)) return false;
  if (!ctx.call || isTrustedService(ctx.principal)) return true;
  const opens = ctx.mayAll?.([person], { perm: null, level: "view" }, { type: "channel", id: at.channelId }) === true;
  if (isMember(ctx.db, at.mainThread, person) && opens) return true;
  await ctx.call("access.share", {
    resource: { type: "channel", id: at.channelId },
    subject: { kind: "person", id: person },
    level: level === "view" ? "view" : "use",
    source: channelSource(at.channelId),
    idempotencyKey: `guest-in:${at.channelId}:${person}:${globalThis.crypto.randomUUID()}`,
  });
  return true;
}
