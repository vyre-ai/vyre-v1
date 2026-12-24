// What came from outside the Space (kernel law 6). Memory that is made from other memory or from a chat leaves it out, so nothing from outside turns into words that look like the Space's own.
import type { MemCtx } from "./projections.ts";

/** Those of these ids that came from outside. Throws when the Gate cannot say: then nothing may be made from them. */
export async function outsideOf(ctx: MemCtx, ids: readonly string[]): Promise<ReadonlySet<string>> {
  if (ids.length === 0) return new Set();
  return new Set(((await ctx.call("gate.text.outside", { ids: [...new Set(ids)] })) as { outside: string[] }).outside);
}
