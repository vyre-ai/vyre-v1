// Somebody is taken out of a channel or a project, and what let them manage it goes with it. access.taken_out: the chat asks (modules/chat/handlers/taken-out.ts), and only the host runs it.
// access.project_taken_out: only the projects module's own removals may ask (host/src/daemon/consumers.ts, MODULE_PATH_CALL).
import type { Ctx } from "../../packages/contracts/src/ctx.ts";
import { fail } from "../../host/src/routes/errors.ts";
import { dropMadeBy } from "./consumers.ts";
import { ownerRowAfterHandover } from "./handlers/share.ts";
import { changed, storeOf } from "./projections.ts";
import type { AccessCtx, AccessStore, ResourceRec } from "./projections.ts";

/**
 * Every Manage they were given on it ends; lower access somebody gave by hand stays that person's to take back, and a grant a project wrote (it carries a source) is that project's. If it was theirs, it becomes
 * `heir`'s, whose own grants the ownership replaces. Answers who owns it now; an owner stays while no heir is known, so nothing is ever without one.
 * `notTheOwner`: whoever asks was only lent the right to manage, so the owner is not theirs to take out.
 */
export function takenOut(
  ctx: Ctx,
  input: { resource: { type: string; id: string }; person: string; heir?: string; notTheOwner?: boolean },
): { owner?: string } {
  if (ctx.origin !== "hook" || ctx.depth !== 0)
    throw fail("permission.no_grant", ctx.trace.traceId, { message: "Only the server itself may do that." });
  const actx = ctx as unknown as AccessCtx;
  const store = storeOf(actx);
  const r = store.resources.get(input.resource.id);
  if (!r || r.type !== input.resource.type) return {};
  if (input.notTheOwner === true && r.ownerId === input.person)
    throw fail("permission.no_grant", ctx.trace.traceId, {
      message: "This channel belongs to them. Only an owner or admin of the company who is in it can take them out.",
    });
  if (endManage(actx, store, r, input.person, input.heir)) changed(actx, store, "assignment");
  return r.ownerId ? { owner: r.ownerId } : {};
}

/** Every Manage somebody gave this person on it by hand ends, also the one a folder keeps for whoever made it (keepOwnerRow in handlers/share.ts), and if it was theirs it is `heir`'s now. True when that changed something. */
function endManage(ctx: AccessCtx, store: AccessStore, r: ResourceRec, person: string, heir: string | undefined): boolean {
  const mine = [...store.grants.entries()].filter(
    ([, g]) =>
      g.level === "manage" &&
      g.resource.id === r.id &&
      g.resource.type === r.type &&
      (g.source === undefined || g.source === `folder-owner:${r.id}`) &&
      (g.subject.kind === "person" || g.subject.kind === "actor") &&
      g.subject.id === person,
  );
  for (const [id] of mine) store.grants.delete(id);
  const moves = r.ownerId === person && heir !== undefined && heir !== person;
  if (moves) {
    r.ownerId = heir;
    dropMadeBy(store, r.id, true);
    ownerRowAfterHandover(ctx, store, r);
  }
  return moves || mine.length > 0;
}

/**
 * Somebody else took this person out of a project: its page, its folder and the project itself are theirs no more. What they owned of it goes to the first in `line` who is still in the company, else to the
 * owner of the company, so a project always has somebody. Answers who that is, when anything changed.
 */
export function projectTakenOut(
  ctx: Ctx,
  input: { things: Array<{ type: string; id: string }>; person: string; line: string[] },
): { heir?: string } {
  const actx = ctx as unknown as AccessCtx;
  const store = storeOf(actx);
  // read from the company itself: a role is written as "owner" or as "rol_owner", so asking who holds it can find nobody
  const spaces = [...store.resources.values()].filter((r) => r.type === "space");
  const line = [...input.line, ...(spaces.length === 1 ? [spaces[0]!.ownerId] : [])];
  const heir = line.find((id): id is string => id !== null && id !== input.person && store.principals.get(id)?.status === "active");
  let ended = false;
  for (const { type, id } of input.things) {
    const r = store.resources.get(id);
    if (r?.type === type && endManage(actx, store, r, input.person, heir)) ended = true;
  }
  if (!ended) return {};
  changed(actx, store, "assignment");
  return heir === undefined ? {} : { heir };
}
