// Reading a chat when the line is down: the page says so and reads again by itself until Vyre answers. An answer, also "not here", ends it.
import type { SurfaceCtx } from "../surface.ts";
import { POLL_MS } from "./watches.ts";

/** What to say when a read failed but may work in a moment; null when it is an answer. */
export function troubleOf(e: unknown, what: "chat" | "page" = "chat"): string | null {
  const x = (e ?? {}) as { code?: string; sentence?: string };
  if (x.code === "network") return `Couldn’t reach Vyre. This ${what} opens when your connection is back.`;
  return /^(internal|provider|rate)/.test(x.code ?? "") ? (x.sentence ?? `Couldn’t open this ${what} yet.`) : null;
}

/** Runs one read of the page at a time. A newer one takes the place of the last, and `stop` ends it. */
export function createAgain(later: SurfaceCtx["later"], lost: (sentence: string) => void, what: () => "chat" | "page" = () => "chat") {
  let turn = 0;
  let cancel = (): void => undefined;
  const run = async (read: () => Promise<void>): Promise<void> => {
    const my = ++turn;
    cancel();
    try {
      await read();
    } catch (e) {
      if (my !== turn) return;
      const why = troubleOf(e, what());
      if (why === null) throw e;
      lost(why);
      cancel = later(POLL_MS, () => void run(read));
    }
  };
  return { run, stop: (): void => (turn++, cancel()) };
}
