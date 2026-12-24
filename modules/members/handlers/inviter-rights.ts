// What an invitation may hand out (modules/members/handlers/invite.ts). An invitation carries a role and groups to somebody who does not exist yet, and the host gives them when it is accepted. So the
// person who invited is asked for twice, when it is made and at every try after it is accepted: could they give a role or a group by hand now? Without this, "Invite people" alone would make an admin.
// The plain Member and Guest are what inviting is for, so they need no more than the permission to invite.
import { fail } from "../../../host/src/routes/errors.ts";
import { notFoundLine } from "../../../lib/words/errors.ts";
import type { MembersCtx } from "../projections.ts";
import { GUEST_ROLE, MEMBER_ROLE, raise } from "../projections.ts";

export const plainRole = (role: string): boolean => role === MEMBER_ROLE || role === GUEST_ROLE;

/** Could the person who made the invitation give a role or a group by hand at this moment? Only a person can: what an agent or an automation invited to is a plain Member or Guest. */
export async function inviterMayGive(ctx: MembersCtx, inviter: string): Promise<boolean> {
  if (!inviter.startsWith("usr_")) return false;
  if (!ctx.mayGiveRoles) raise(ctx.trace.traceId, "internal.unavailable");
  return ctx.mayGiveRoles(ctx.space, inviter);
}

/**
 * Is the person who made the invitation in this channel, and do they manage it, at this moment? The host adds the newcomer, so nothing else asks (host/src/seams/inviter-rights.ts answers).
 */
export async function inviterMayAddTo(ctx: MembersCtx, inviter: string, channelId: string): Promise<"yes" | "no" | "unseen"> {
  if (!inviter.startsWith("usr_")) return "no";
  if (!ctx.mayAddToChannel) raise(ctx.trace.traceId, "internal.unavailable");
  return ctx.mayAddToChannel(inviter, channelId);
}

/** Refuses an invitation into a channel its maker could not add people to. A closed channel they are not in gets the door's own answer for one that does not exist (host/src/invoke.ts), so nobody learns that it does. */
export async function checkChannels(ctx: MembersCtx, channels: readonly string[]): Promise<void> {
  for (const channelId of channels) {
    const may = await inviterMayAddTo(ctx, ctx.principal?.id ?? "", channelId);
    if (may === "unseen")
      throw fail("permission.not_found", ctx.trace.traceId, {
        message: notFoundLine("channel"),
        details: { cap: "members.invites.create", reason: "not_found" },
      });
    if (may === "no") raise(ctx.trace.traceId, "permission.no_grant", "You can invite people only to channels you are in and manage.");
  }
}

/** Refuses an invitation, or a join link, that offers more than its maker could give by hand. */
export async function checkOffer(ctx: MembersCtx, role: string, groups: readonly string[] = []): Promise<void> {
  if (plainRole(role) && groups.length === 0) return;
  if (await inviterMayGive(ctx, ctx.principal?.id ?? "")) return;
  raise(
    ctx.trace.traceId,
    "permission.role_lacks_permission",
    ctx.principal?.kind === "person"
      ? "You can invite people as Member or Guest, without a group. For another role or a group, ask an admin."
      : "Only a person can invite somebody with another role than Member or Guest, or into a group.",
  );
}

const LABELS = ["public", "internal", "confidential", "restricted"];

type RoleShape = { permissions?: string[]; clearance?: string };

/** The role somebody comes in with when the inviter can not give the offered one: Member when the offer holds everything a Member has, else Guest. Never more than was offered. */
async function roleInstead(ctx: MembersCtx, offered: string): Promise<string> {
  const read = async (roleId: string) => ((await ctx.call("access.roles.get", { roleId })) as { role: RoleShape }).role;
  let offer: RoleShape;
  try {
    offer = await read(offered);
  } catch (e) {
    // the role is gone, so nobody can tell what it held; any other fault is tried again
    if ((e as { error?: { code?: string } }).error?.code === "validation.not_found") return GUEST_ROLE;
    throw e;
  }
  const member = await read(MEMBER_ROLE);
  const has = new Set(offer.permissions ?? []);
  const rank = (r: RoleShape): number => LABELS.indexOf(r.clearance ?? "");
  const holdsAll =
    member.permissions !== undefined &&
    member.permissions.every((p) => has.has(p)) &&
    rank(member) >= 0 &&
    rank(offer) >= rank(member);
  return holdsAll ? MEMBER_ROLE : GUEST_ROLE;
}

/** The role an accepted invitation gives now: the offered one while the inviter could give it by hand, else the smaller one. Once it was made smaller (`before`) it stays so. */
export async function roleToGive(ctx: MembersCtx, offered: string, inviter: string, before?: string): Promise<string> {
  if (plainRole(offered)) return offered;
  if (before !== undefined && before !== offered) return before;
  return (await inviterMayGive(ctx, inviter)) ? offered : roleInstead(ctx, offered);
}
