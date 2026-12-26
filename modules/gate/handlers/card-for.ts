// A held act is passed on: its card is told again, in names the new reader may see as well. The tasks module asks it in the very step that hands the card on, so nobody reads names that were chosen for somebody else.
import type { CardRow } from "../../../lib/hold-rows.ts";
import { laterOf } from "../later.ts";
import { holdsWhere, type GateCtx } from "../projections.ts";
import { hasRows, holdRows, type Reader } from "./hold-rows.ts";

/** `rows`: what stands on the card now, or null when it can not be told in words and the card shows the call. Nothing at all: this card has no such rows, and stays as it is. */
export async function cardFor(ctx: GateCtx, i: { taskId: string; to: Reader; readers: Reader[] }): Promise<{ rows?: CardRow[] | null }> {
  const h = holdsWhere(ctx.db, "task_id = ? AND state = 'held'", i.taskId)[0];
  if (!h || h.askedBy) return {};
  const { cap, input } = laterOf(h.capName, h.input) ?? { cap: h.capName, input: h.input };
  if (!hasRows(cap)) return {};
  const rows = await holdRows(ctx, cap, input, { approver: i.to, readers: [h.approver, ...i.readers], maker: h.actingFor ?? h.principal.id, self: h.principal });
  return { rows: rows ?? null };
}
