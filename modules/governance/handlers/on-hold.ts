// The answer to "may this be deleted for good?" (packages/contracts/src/legal-hold.ts): which of these things are on hold, themselves or by something they are under.
// DECISION: an Owner's written reason lets through the one erase it was given for, known by the trace of that call and the Owner who made it. Both, because a caller may choose its own trace
// (x-vyre-trace) and can read this one from a live event: with the trace alone, anybody could delete held things while an override runs. It is kept in memory only: a server that stops half way forgets it, and
// the holds stand again.
import { ensure } from "../projections.ts";
import type { GovCtx } from "../projections.ts";
import type { HoldItem } from "../../../packages/contracts/src/legal-hold.ts";

const overriding = new Set<string>();
const keyOf = (ctx: Pick<GovCtx, "trace" | "principal">): string => `${ctx.trace.traceId} ${ctx.principal.kind} ${ctx.principal.id}`;

/** Run `work` with the holds set aside for the calls it makes, and only for those. */
export async function withHoldsSetAside<T>(ctx: Pick<GovCtx, "trace" | "principal">, work: () => Promise<T>): Promise<T> {
  const id = keyOf(ctx);
  if (overriding.has(id)) return work();
  overriding.add(id);
  try {
    return await work();
  } finally {
    overriding.delete(id);
  }
}

export function onHoldAmong(
  ctx: Pick<GovCtx, "db" | "trace" | "principal">,
  input: { items: readonly HoldItem[] },
): { held: string[]; overridden: boolean } {
  if (overriding.has(keyOf(ctx))) return { held: [], overridden: true };
  ensure(ctx);
  const on = new Set(
    (ctx.db.all(`SELECT "targetId" FROM governance_hold`) as { targetId: string }[]).map((r) => r.targetId),
  );
  if (on.size === 0) return { held: [], overridden: false };
  return {
    held: input.items.filter((i) => on.has(i.id) || (i.under ?? []).some((u) => on.has(u))).map((i) => i.id),
    overridden: false,
  };
}
