// A watched read that was lost on the way: which failures count as lost, and when the read is asked again.
import type { Clock } from "../clock.ts";
import type { DataError } from "./types.ts";

const AGAIN_FIRST_MS = 2000;
const AGAIN_MAX_MS = 10_000;

/** Nobody answered, or something in front of the Space did (it restarts, its proxy shows an error page). The Space saying that another service is down is an answer. */
export function lostOnTheWay(e: DataError): boolean {
  if (e.code === "network") return true;
  const status = (e.cause as { status?: unknown } | undefined)?.status;
  return (status === 502 || status === 503 || status === 504) && !/^(provider|timeout\.provider)/.test(e.code ?? "");
}

/** How long to wait after this many losses in a row: longer each time, never longer than ten seconds. */
export const againAfter = (losses: number): number => Math.min(AGAIN_MAX_MS, AGAIN_FIRST_MS * 2 ** (losses - 1));

/** One waiting read at a time: of two moments the sooner one counts. */
export function oneWait(clock: Clock, read: () => void): { in(ms: number): void; stop(): void } {
  let held: { at: number; stop: () => void } | null = null;
  const stop = (): void => {
    held?.stop();
    held = null;
  };
  return {
    in(ms) {
      const at = clock.now() + ms;
      if (held && held.at <= at) return;
      stop();
      held = {
        at,
        stop: clock.later(ms, () => {
          held = null;
          read();
        }),
      };
    },
    stop,
  };
}
