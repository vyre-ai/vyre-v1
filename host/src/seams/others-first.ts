// The server does one thing at a time, so long work gives everybody else a turn in between.
import { realClock } from "../../../kernel/src/clock/index.ts";

/** Whoever waits goes first, then this goes on. */
export const othersFirst = (): Promise<void> => new Promise((done) => setImmediate(done));

/** Not the time of day: that can be set back in the middle. */
const running = (): number => realClock.monotonic?.() ?? realClock.now();
/** Work goes on this long before others get a turn. */
const TURN_MS = 10;
/** For many small steps: call it before each one. It waits only when the last turn was long enough ago. */
export function turns(): () => Promise<void> {
  let since = running();
  return async () => {
    if (running() - since < TURN_MS) return;
    await othersFirst();
    since = running();
  };
}
