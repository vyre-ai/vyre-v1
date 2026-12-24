// The clock the app hands every surface (ctx.now and ctx.later). The time is the runtime's clock, the same one every place reads. The one timer is made here, once, for all surfaces:
// AbortSignal.timeout is the platform's own timer, so a surface never starts a raw timer and the host can swap this for a test clock.
import type { Clock } from "../../../../ui/src/v2/clock.ts";

/** The part of the shell runtime this needs. */
export interface ClockSource {
  clock(): { now: number };
}

export function createAppClock(rt: ClockSource | null): Clock {
  return {
    // with no Space open (a sample on its own) the page's own start time stands still: nothing in a Space is dated by it
    now: () => (rt ? rt.clock().now : Math.round(globalThis.performance.timeOrigin)),
    later(ms, fn) {
      const t = AbortSignal.timeout(Math.max(0, ms));
      const run = (): void => fn();
      t.addEventListener("abort", run, { once: true });
      return () => t.removeEventListener("abort", run);
    },
  };
}
