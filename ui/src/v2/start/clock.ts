// The one clock (K10): a surface reads time and waits only through what its context gives it (ctx.now, ctx.later), never from the system.
// Without them (a context built by hand) nothing waits and the time reads 0, so a surface still draws.

export interface Clock {
  /** milliseconds since 1970, from the product's clock */
  now(): number;
  /** run `fn` once, `ms` from now; the returned function cancels it */
  after(ms: number, fn: () => void): () => void;
}

export const NO_CLOCK: Clock = { now: () => 0, after: () => () => {} };

interface Ctxish { now?: () => number; later?: (ms: number, fn: () => void) => () => void; clock?: Clock }

/** The clock a surface context carries: its now and later, else a `clock` (the tests' manual one), else none. */
export const clockOf = (ctx: unknown): Clock => {
  const c = (ctx ?? {}) as Ctxish;
  if (typeof c.now === "function" && typeof c.later === "function") return { now: () => c.now!(), after: (ms, fn) => c.later!(ms, fn) };
  return c.clock ?? NO_CLOCK;
};
