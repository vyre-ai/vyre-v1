// One shared build box, many agents: test files take turns, so a busy box makes a run wait instead of fail.
// Works only where the folder exists (our box). Its file "max" says how many test files may run at once. VYRE_TEST_SLOTS=off never waits (the join).
import fs from "node:fs";
import path from "node:path";
import { realClock } from "../../kernel/src/clock/index.ts";

const DIR = "/var/lib/vyre-test-slots";
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};
const holder = (f) => {
  try {
    return Number(fs.readFileSync(f, "utf8")) || 0;
  } catch {
    return -1; // gone
  }
};

const LEFT = 10_000; // a number is written the moment its place is made: one still empty after this was left by a full disk or a stop
const leftEmpty = (f, now) => {
  try {
    const s = fs.statSync(f);
    return s.size === 0 && now - s.mtimeMs > LEFT;
  } catch {
    return false; // gone
  }
};

/** Waits for a free place and gives back the function that frees it. A place whose process is gone, or that was left empty, counts as free. */
export async function takeSlot({ dir = process.env.VYRE_TEST_SLOTS || DIR, every = 150, clock = realClock, write = fs.writeSync } = {}) {
  let max;
  try {
    max = dir === "off" ? 0 : Number(fs.readFileSync(path.join(dir, "max"), "utf8"));
  } catch {
    max = 0; // not our box
  }
  if (!(max > 0)) return () => {};
  const mine = [];
  const tryTake = () => {
    for (let i = 0; i < max; i++) {
      const f = path.join(dir, `slot-${i}`);
      let fd;
      try {
        fd = fs.openSync(f, "wx");
      } catch (e) {
        if (e.code !== "EEXIST") return true; // the folder went away or is full: never stand in the way of a test
        const pid = holder(f);
        if (pid > 0 ? !alive(pid) : leftEmpty(f, clock.now())) fs.rmSync(f, { force: true });
        continue;
      }
      try {
        write(fd, String(process.pid));
        mine.push(f);
      } catch {
        fs.rmSync(f, { force: true }); // the disk is full: the test runs without a place, and the place stays free for the next
      } finally {
        fs.closeSync(fd);
      }
      return true;
    }
    return false;
  };
  while (!tryTake()) await clock.sleep(every + (process.pid % every)); // each process waits a little differently
  return () => mine.splice(0).forEach((f) => holder(f) === process.pid && fs.rmSync(f, { force: true }));
}
