// Ends a child of this process and waits for it, at most `ms`. The wait's own timer goes with it: one left running keeps a server that has closed everything alive until main.ts ends it by force.
import type { ChildProcess } from "node:child_process";
import { realClock } from "../../../kernel/src/clock/index.ts";

export async function endChild(child: ChildProcess, ms: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  let done: () => void = () => {};
  const ended = new Promise<void>((r) => {
    done = r;
  });
  child.once("exit", done);
  const limit = realClock.setTimer(ms, done);
  child.kill();
  await ended;
  limit.cancel();
  child.off("exit", done);
}
