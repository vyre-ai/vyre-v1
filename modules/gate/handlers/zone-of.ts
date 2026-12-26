import type { GateCtx } from "../projections.ts";

/** The time zone a person set for themselves; undefined when they set none or it cannot be read (what asks then says which clock it uses). */
export async function zoneOf(ctx: Pick<GateCtx, "call">, personId: string): Promise<string | undefined> {
  try {
    return ((await ctx.call?.("settings.public_of", { personId })) as { timezone?: string } | null)?.timezone;
  } catch {
    return undefined;
  }
}
