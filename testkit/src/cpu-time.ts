import assert from "node:assert/strict";

// CPU time of a synchronous call, for timing tests that must not fail because a busy runner stole the clock (rc.43: a case that takes 30 ms of CPU read
// 437 ms of wall time in CI). One run, no best-of-N: code that is quadratic on the input burns CPU in every run, so the limit stays honest.
// process.threadCpuUsage (Node 23.9 and later) counts only this thread; process.cpuUsage is the fallback and counts the whole process, which is
// the same thing in a test that runs one synchronous call.

export interface Timed<T> {
  out: T;
  /** CPU milliseconds the call used (user + system). */
  cpuMs: number;
  /** Wall-clock milliseconds, for a hang guard only. */
  wallMs: number;
}

const usage = (): { user: number; system: number } => {
  const p = process as unknown as { threadCpuUsage?: () => { user: number; system: number } };
  return typeof p.threadCpuUsage === "function" ? p.threadCpuUsage() : process.cpuUsage();
};

// the wall clock is only ever a hang guard here, and it is read in one place
const wallNow = (): number => performance.now();

/** Runs `fn` once and measures it. */
export function timeCpu<T>(fn: () => T): Timed<T> {
  const w0 = wallNow();
  const c0 = usage();
  const out = fn();
  const c1 = usage();
  return { out, cpuMs: (c1.user - c0.user + (c1.system - c0.system)) / 1000, wallMs: wallNow() - w0 };
}

/** The wall-clock ceiling for a case with a CPU limit: ten times the limit, there only to catch a hang. */
export const wallCeiling = (cpuLimitMs: number): number => cpuLimitMs * 10;

/** The async form of timeCpu: the CPU this thread used between the start and the end of the await. */
export async function timeCpuAsync<T>(fn: () => Promise<T>): Promise<Timed<T>> {
  const w0 = wallNow();
  const c0 = usage();
  const out = await fn();
  const c1 = usage();
  return { out, cpuMs: (c1.user - c0.user + (c1.system - c0.system)) / 1000, wallMs: wallNow() - w0 };
}

/** Runs `fn` once and fails unless it used less than `limitMs` of CPU and finished inside the wall ceiling (ten times the limit, a hang guard). */
export function assertWithinCpu<T>(label: string, limitMs: number, fn: () => T): T {
  const { out, cpuMs, wallMs } = timeCpu(fn);
  assert.ok(cpuMs < limitMs, `${label}: ${Math.round(cpuMs)} ms of CPU (limit ${limitMs} ms)`);
  assert.ok(
    wallMs < wallCeiling(limitMs),
    `${label}: ${Math.round(wallMs)} ms of wall time (hang guard ${wallCeiling(limitMs)} ms)`,
  );
  return out;
}

/** The same for an async call: the CPU this thread used between the start and the end of the await. */
export async function assertWithinCpuAsync<T>(label: string, limitMs: number, fn: () => Promise<T>): Promise<T> {
  const { out, cpuMs, wallMs } = await timeCpuAsync(fn);
  assert.ok(cpuMs < limitMs, `${label}: ${Math.round(cpuMs)} ms of CPU (limit ${limitMs} ms)`);
  assert.ok(
    wallMs < wallCeiling(limitMs),
    `${label}: ${Math.round(wallMs)} ms of wall time (hang guard ${wallCeiling(limitMs)} ms)`,
  );
  return out;
}

/** The longest the loop was held while `watchHeld` was on, in this thread's own CPU time: on a busy machine the wall clock also counts the time other programs ran. */
export interface Held {
  cpuMs: number;
  /** The longest wall-clock stretch, for a hang guard only. */
  wallMs: number;
}

/** Watches how long the loop is held, for work that gives it back in between. `stop` also counts the stretch still open. A wait that uses no CPU (a disk, a lock) is not counted. */
export function watchHeld(everyMs = 5): { stop: () => Held } {
  const held: Held = { cpuMs: 0, wallMs: 0 };
  let cpu = usage();
  let wall = wallNow();
  const tick = (): void => {
    const c = usage();
    const w = wallNow();
    held.cpuMs = Math.max(held.cpuMs, (c.user - cpu.user + (c.system - cpu.system)) / 1000);
    held.wallMs = Math.max(held.wallMs, w - wall);
    cpu = c;
    wall = w;
  };
  const timer = setInterval(tick, everyMs);
  return {
    stop: () => {
      clearInterval(timer);
      tick();
      return held;
    },
  };
}
