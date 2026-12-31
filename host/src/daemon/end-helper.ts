// The helper of end-surely.ts, a process of its own: `node end-helper.ts <server pid> <ms>`, its stdin a pipe from that server. The pipe closing means the server is gone, and the helper leaves. The time
// running out with the pipe still open means the server is stuck, and the helper kills it. It imports the clock and nothing else, so it starts whatever state the server is in.
import { realClock } from "../../../kernel/src/clock/index.ts";

const [pid, ms] = process.argv.slice(2).map(Number) as [number, number];
const leave = (): void => process.exit();
process.stdin.on("error", leave).on("end", leave).resume();
realClock.setTimer(ms, () => {
  try {
    process.kill(pid, "SIGKILL");
  } catch (e) {
    // gone in the same moment: nothing left to end
    if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
  }
  leave();
});
