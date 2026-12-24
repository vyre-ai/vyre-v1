// The question an open view asks about its person: may they still see this? Only a yes that comes in time counts. An error is a no, and so is silence, or a question nobody answers would keep the picture running.
import { realClock } from "../../../kernel/src/clock/index.ts";
import type { Timer } from "../../../kernel/src/clock/index.ts";

/** How long an open view waits for its answer. A no closes the view, and whoever may still watch opens it again. */
const ANSWER_MS = 5_000;

export async function yesInTime(answer: Promise<boolean>, ms: number = ANSWER_MS): Promise<boolean> {
  let limit: Timer | undefined;
  const silence = new Promise<boolean>((r) => {
    limit = realClock.setTimer(ms, () => r(false));
  });
  return Promise.race([answer.catch(() => false), silence]).finally(() => limit?.cancel());
}
