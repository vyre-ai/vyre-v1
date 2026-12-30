// A point is saved after its turn has gone on (checkpoints.ts), so a short turn can answer before its point exists. Every save in flight is noted here, so the list a person sees waits for it
// instead of saying there is no point.
import { realClock, type Timer } from "../../kernel/src/clock/index.ts";

const flights = new Map<string, Set<Promise<unknown>>>();

/** A save of this store has begun. `save` never rejects. */
export function noteSave(gitDir: string, save: Promise<unknown>): void {
  const all = flights.get(gitDir) ?? new Set<Promise<unknown>>();
  flights.set(gitDir, all.add(save));
  void save.then(() => {
    all.delete(save);
    if (!all.size && flights.get(gitDir) === all) flights.delete(gitDir);
  });
}

/** Waits for the saves of these stores that are in flight now, at most `ms` in all. False when one is still going. */
export async function savesDone(gitDirs: readonly string[], ms: number): Promise<boolean> {
  const going = gitDirs.flatMap((d) => [...(flights.get(d) ?? [])]);
  if (!going.length) return true;
  let timer: Timer | undefined;
  const gaveUp = new Promise<boolean>((r) => {
    timer = realClock.setTimer(ms, () => r(false));
  });
  try {
    return await Promise.race([Promise.all(going).then(() => true), gaveUp]);
  } finally {
    timer?.cancel();
  }
}
