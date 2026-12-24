// The kernel's one clock (K10, DESIGN-kernel 0.2 and 0.6 item 5). Time and timers come from here and nowhere else, so a
// month can be simulated and any run replayed. `realClock` reads the system. `createTestClock` is moved by hand: it never
// waits, and a timer fires when the test moves time past it. Nothing else in the product uses this yet; the baseline
// in scripts/clock-baseline.json counts the direct reads that remain, and may only go down.

export interface Timer {
  cancel(): void;
  /** The real clock only: this timer alone does not keep the process alive (a start-up look, a background sweep). The test clock has no process to hold. */
  unref?(): void;
}

export interface Clock {
  /** Milliseconds since the epoch. */
  now(): number;
  /** Milliseconds the process has been running: setting the computer's clock does not move it. */
  monotonic?(): number;
  /** Run `fn` once after `ms`. Cancel with the returned handle. */
  setTimer(ms: number, fn: () => void): Timer;
  /** Run `fn` every `ms` until cancelled. An interval counts from its last due time, so a slow `fn` does not move it. */
  setEvery(ms: number, fn: () => void): Timer;
  /** Resolve after `ms`. */
  sleep(ms: number): Promise<void>;
}

export interface TestClock extends Clock {
  /** Move time forward by `ms`, firing every timer that falls due, in due order, each at its own due time. Returns the new time. */
  advance(ms: number): number;
  /** Like `advance`, and lets promise callbacks run between timers, so awaiting code sees each step. */
  advanceAsync(ms: number): Promise<number>;
  /** Move to `ms` (the same as `advance` when later; time may be set back, and no timer fires going back). */
  set(ms: number): void;
  /** Timers waiting, so a test can assert that nothing is left running. */
  pending(): number;
  /** The time the next timer is due, or null. */
  nextDue(): number | null;
}

export const TEST_CLOCK_START = 1_760_000_000_000;

export const realClock: Clock = {
  now: () => Date.now(),
  monotonic: () => performance.now(),
  setTimer(ms, fn) {
    const t = setTimeout(fn, ms);
    return { cancel: () => clearTimeout(t), unref: () => void t.unref() };
  },
  setEvery(ms, fn) {
    const t = setInterval(fn, ms);
    return { cancel: () => clearInterval(t), unref: () => void t.unref() };
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

interface Entry {
  id: number;
  at: number;
  every: number | null;
  fn: () => void;
}

export function createTestClock(start: number = TEST_CLOCK_START): TestClock {
  let t = start;
  let seq = 0;
  let entries: Entry[] = [];

  const add = (ms: number, every: number | null, fn: () => void): Timer => {
    if (!(ms >= 0)) throw new RangeError("a timer needs a delay of 0 or more");
    if (every !== null && !(every > 0)) throw new RangeError("an interval needs a delay above 0");
    const e: Entry = { id: ++seq, at: t + ms, every, fn };
    entries.push(e);
    return { cancel: () => void (entries = entries.filter((x) => x !== e)) };
  };

  const due = (limit: number): Entry | undefined => {
    let best: Entry | undefined;
    for (const e of entries)
      if (e.at <= limit && (!best || e.at < best.at || (e.at === best.at && e.id < best.id))) best = e;
    return best;
  };

  const fire = (e: Entry): void => {
    t = Math.max(t, e.at);
    if (e.every === null) entries = entries.filter((x) => x !== e);
    else e.at += e.every;
    e.fn();
  };

  const forward = (ms: number): number => {
    if (!(ms >= 0)) throw new RangeError("a clock only moves forward");
    return t + ms;
  };

  return {
    now: () => t,
    setTimer: (ms, fn) => add(ms, null, fn),
    setEvery: (ms, fn) => add(ms, ms, fn),
    sleep: (ms) => new Promise<void>((resolve) => void add(ms, null, resolve)),
    advance(ms) {
      const limit = forward(ms);
      for (let e = due(limit); e; e = due(limit)) fire(e);
      t = limit;
      return t;
    },
    async advanceAsync(ms) {
      const limit = forward(ms);
      await Promise.resolve();
      for (let e = due(limit); e; e = due(limit)) {
        fire(e);
        await new Promise<void>((r) => setImmediate(r));
      }
      t = limit;
      return t;
    },
    set(ms) {
      if (ms >= t) this.advance(ms - t);
      else t = ms;
    },
    pending: () => entries.length,
    nextDue: () => (entries.length === 0 ? null : Math.min(...entries.map((e) => e.at))),
  };
}
