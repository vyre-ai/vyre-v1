// Is it still what it was? Giving back, going to sleep and taking over all wait for the desktop in the middle. Meanwhile somebody else may have taken the controls, so each of them asks here again before it
// writes anything down: what an old press decided never ends the turn of the next person. And a desktop that is being stopped is given to nobody until it has stopped.
import { takeOverCount } from "../live-views.ts";
import { computerBy, hostOf } from "../projections.ts";
import type { CompCtx, ComputerRow } from "../projections.ts";

/** Note this right after reading the row. The answer is true as long as the computer is in the same state, and nobody took the controls since. */
export function sameAsNow(ctx: CompCtx, c: Pick<ComputerRow, "computerId" | "state">): () => boolean {
  const before = takeOverCount(c.computerId);
  return () => takeOverCount(c.computerId) === before && computerBy(ctx.db, c.computerId)?.state === c.state;
}

/** The desktop may believe something older than the row: tell it again who has the controls now. If they change hands while it listens, this may land after the newer word, so it is told once more. */
export async function tellDesktop(ctx: CompCtx, computerId: string): Promise<void> {
  for (;;) {
    const c = computerBy(ctx.db, computerId);
    if (!c) return;
    const same = sameAsNow(ctx, c);
    try {
      if (c.state === "takeover" && c.takeoverBy !== undefined)
        await hostOf(ctx, computerId).takeover({ computerId, personId: c.takeoverBy });
      else if (c.state === "working") await hostOf(ctx, computerId).giveBack(computerId);
      else return;
    } catch (e) {
      ctx.log.warn("computer: the desktop could not be told who has the controls", {
        computerId,
        reason: e instanceof Error ? e.message.slice(0, 200) : "unknown",
      });
    }
    if (same()) return;
  }
}

const stops = new Map<string, Promise<void>>();

/** Is this desktop being stopped right now? */
export const isStopping = (computerId: string): boolean => stops.has(computerId);

/** Wait until a stop that is under way has ended, whichever way it ended. */
export async function afterStop(computerId: string): Promise<void> {
  for (let p = stops.get(computerId); p !== undefined; p = stops.get(computerId)) await p;
}

/** Run a stop so that nobody takes the controls of a desktop that is going away under them. */
export async function whileStopping<T>(computerId: string, stop: () => Promise<T>): Promise<T> {
  let ended!: () => void;
  stops.set(computerId, new Promise<void>((r) => (ended = r)));
  try {
    return await stop();
  } finally {
    stops.delete(computerId);
    ended();
  }
}
