// The goal or automation a held act is about, by the name its owner gave it: read from the thing itself, never from the call.
import { namesItsOwn, ownName } from "../../../lib/hold-own-words.ts";
import type { GateCtx } from "../projections.ts";

/** Undefined when it can not be read: the question then keeps its plain words. */
export async function ownNameOf(ctx: GateCtx, cap: string, input: unknown): Promise<string | undefined> {
  if (!namesItsOwn(cap)) return undefined;
  const { goalId, automationId } = (input ?? {}) as { goalId?: unknown; automationId?: unknown };
  try {
    if (cap.startsWith("goals.")) {
      const r = (await ctx.call?.("goals.get", { goalId })) as { goal?: { title?: unknown } } | null;
      return typeof r?.goal?.title === "string" ? ownName(r.goal.title) || undefined : undefined;
    }
    const r = (await ctx.call?.("automations.get", { automationId })) as { automation?: { name?: unknown } } | null;
    return typeof r?.automation?.name === "string" ? ownName(r.automation.name) || undefined : undefined;
  } catch {
    return undefined;
  }
}
