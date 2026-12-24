// The one clock a surface sees. A surface never reads the system clock or starts a timer: it asks ctx.now() and ctx.later(). In the app the host drives them from the runtime's clock;
// in the harness and in tests they come from a TestClock that a test sets and advances, so a screen that shows "2 min ago" or a stream that replays frames is the same every time.

export interface Clock {
  /** Milliseconds since the epoch. */
  now(): number;
  /** Run `fn` after `ms`; the returned function cancels it. */
  later(ms: number, fn: () => void): () => void;
}

export interface TestClock extends Clock {
  /** Jump to a time without running what is due (use advance to run it). */
  set(ms: number): void;
  /** Move time forward, running every `later` that falls due, in order, each at its own time. */
  advance(ms: number): void;
  /** How many `later` callbacks are waiting. */
  pending(): number;
}

/** 17 Dec 2026, 09:00 UTC: the day the 2.0 prototype was drawn on, so sample dates read right. */
export const TEST_START = 1797498000000;

export function createTestClock(start: number = TEST_START): TestClock {
  let t = start;
  let seq = 0;
  const due: { at: number; seq: number; fn: () => void }[] = [];
  return {
    now: () => t,
    set(ms) {
      t = ms;
    },
    later(ms, fn) {
      const e = { at: t + Math.max(0, ms), seq: seq++, fn };
      due.push(e);
      return () => {
        const i = due.indexOf(e);
        if (i >= 0) due.splice(i, 1);
      };
    },
    advance(ms) {
      const end = t + ms;
      for (;;) {
        due.sort((a, b) => a.at - b.at || a.seq - b.seq);
        const next = due[0];
        if (!next || next.at > end) break;
        due.shift();
        t = Math.max(t, next.at);
        next.fn();
      }
      t = end;
    },
    pending: () => due.length,
  };
}
