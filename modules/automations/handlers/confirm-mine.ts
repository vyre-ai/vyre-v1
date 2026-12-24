// automations.confirm_mine: a person says the steps of an older Automation, whose writers nobody kept, are theirs (unkept.ts).
import { isForwarded, isOwnPress } from "../../../lib/trust.ts";
import { emitAuto, getAutomation, out, raise } from "../projections.ts";
import type { AutoCtx } from "../projections.ts";
import { claimable } from "../unkept.ts";
import { mustChange, visible } from "./defs.ts";

export async function confirmMine(ctx: AutoCtx, input: { automationId: string; expectedVersion: number }): Promise<unknown> {
  if (!isOwnPress(ctx) || isForwarded(ctx) || (ctx.depth ?? 0) > 0)
    raise(ctx, "validation.precondition_failed", "Only a person can say that these steps are theirs, on the automation's page.", { reason: "person_only" });
  const a = visible(ctx, getAutomation(ctx, input.automationId));
  await mustChange(ctx, a);
  if (input.expectedVersion !== a.version)
    raise(ctx, "validation.version_conflict", "This automation changed since you opened it. Read its steps again.", { current: a.version, expected: input.expectedVersion });
  const authors = claimable(ctx.db, a.id, a.version, ctx.principal.id);
  if (authors) {
    ctx.db.run("UPDATE automations_versions SET authors = ? WHERE automation_id = ? AND n = ?", JSON.stringify(authors), a.id, a.version);
    emitAuto(ctx, "automation.updated", a.id, { version: a.version, fields: ["authors"] });
  }
  return { automation: out(a) };
}
