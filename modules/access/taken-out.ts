// access.taken_out: somebody is taken out of a channel, and what let them manage it goes with it. The chat asks (modules/chat/handlers/taken-out.ts); only the host runs it.
import type { Ctx } from "../../packages/contracts/src/ctx.ts";
import { fail } from "../../host/src/routes/errors.ts";
import { dropMadeBy } from "./consumers.ts";
import { changed, storeOf } from "./projections.ts";
import type { AccessCtx } from "./projections.ts";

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
  const mine = [...store.grants.entries()].filter(
    ([, g]) =>
      g.level === "manage" &&
      g.resource.id === r.id &&
      g.resource.type === r.type &&
      g.source === undefined &&
      (g.subject.kind === "person" || g.subject.kind === "actor") &&
      g.subject.id === input.person,
  );
  for (const [id] of mine) store.grants.delete(id);
  const moves = r.ownerId === input.person && input.heir !== undefined && input.heir !== input.person;
  if (moves) {
    r.ownerId = input.heir!;
    dropMadeBy(store, r.id, true);
  }
  if (moves || mine.length > 0) changed(actx, store, "assignment");
  return r.ownerId ? { owner: r.ownerId } : {};
}
