// Numbers module (lane L3): what a number means, in one place.
import { handlers } from "./handlers/index.ts";
import { weekly } from "./handlers/review.ts";
import type { NumbersCtx } from "./projections.ts";

export { handlers };

/** Looked at every hour; speaks on Monday only, and only when something waits. */
export const periodic = {
  "numbers.weekly": { everyMs: 3_600_000, immediate: true, run: (ctx: NumbersCtx): Promise<string[]> => weekly(ctx) },
};
