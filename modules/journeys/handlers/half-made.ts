// journeys.create makes the record type first and saves the Journey last. A power cut between them leaves a type that no Journey uses and that refuses the name for good.
import { raise } from "../projections.ts";
import type { JourneysCtx } from "../projections.ts";

const making = new Set<string>();

/** One create of a name at a time, so a create that is still running is never mistaken for one that was cut. */
export async function oneAtATime<T>(ctx: JourneysCtx, name: string, run: () => Promise<T>): Promise<T> {
  const key = `${ctx.space}:${name.toLowerCase()}`;
  if (making.has(key)) raise(ctx, "validation.duplicate", "A Journey with that name is being made.", { reason: "journey_name" });
  making.add(key);
  try {
    return await run();
  } finally {
    making.delete(key);
  }
}

/** Whether `have` says everything `want` says. It may say more about a thing (the schema fills in defaults), never list more things. */
function holds(have: unknown, want: unknown): boolean {
  if (Array.isArray(want))
    return Array.isArray(have) && have.length === want.length && want.every((w, i) => holds(have[i], w));
  if (want === null || typeof want !== "object") return have === want;
  if (have === null || typeof have !== "object") return false;
  return Object.entries(want).every(([k, v]) => holds((have as Record<string, unknown>)[k], v));
}

/** Asked only when making the type failed: the type is there already, exactly as this Journey would make it: its own leftover. A type someone made or changed is not. */
export async function typeLeftBehind(ctx: JourneysCtx, type: string, def: Record<string, unknown>): Promise<boolean> {
  try {
    const one = (await ctx.call!("schema.types.get", { type })) as { type?: unknown };
    return holds(one.type, def);
  } catch {
    return false;
  }
}
