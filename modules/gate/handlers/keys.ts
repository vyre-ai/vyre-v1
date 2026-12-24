// Stuck keys (review of v2-door finding 5). A call that began and never said how it ended leaves its repeat key started, and the same key is refused as "may have gone through". A person
// can look at those and free one once they have checked the other side. Person only, held for nobody else, logged (audit: always). What is shown is what the call was (its capability),
// who asked and since when: the input itself was never kept, only its hash.
import type { GateCtx } from "../projections.ts";
import { raise } from "../projections.ts";

const need = (ctx: GateCtx) => {
  if (ctx.principal.kind !== "person")
    raise(ctx, "permission.role_lacks_permission", "Only a person can look at these or free one.");
  if (!ctx.keys) raise(ctx, "internal.not_implemented", "This server does not keep these yet.");
  return ctx.keys;
};

/** The calls that began and did not say how they ended, for a person to check on the other side. */
export async function keysList(ctx: GateCtx, _input: Record<string, never>) {
  const keys = need(ctx);
  const rows = await keys.started();
  return {
    keys: rows.map((r) => ({
      keyId: r.key,
      capability: r.cap,
      askedBy: r.principal,
      startedAt: r.at,
    })),
  };
}

/** Free one stuck key after the person has looked: the same call may then be made again. `startedAt` must be the start time of the entry they were shown, so a yes to one entry cannot free another. */
export async function keysRelease(ctx: GateCtx, input: { keyId: string; startedAt: number }) {
  const keys = need(ctx);
  const found = (await keys.started()).find((r) => r.key === input.keyId);
  if (!found) raise(ctx, "validation.not_found", "That call is not waiting: it finished, or it was freed already.");
  if (input.startedAt !== found.at)
    raise(ctx, "validation.bad_input", "That is not the entry you were shown: it started at a different time. Look at the list again.", { field: "startedAt" });
  const released = await keys.release(input.keyId);
  return { released, capability: found.cap, askedBy: found.principal, startedAt: found.at };
}
