// Ticks from the Space ("something changed") come as fast as the Space changes; a re-read of every watched list is a round of dozens of calls. On a big Space the ticks outrun the rounds, and one press of the
// person (opening a record) saw the shell's lists asked for eight times over, the browser queueing them on its six connections (rc.45, 30 Nov: 211 to 232 calls per open). This keeps the rule simple and
// never stale: a tick that arrives while a round is in flight or waiting asks for ONE more round, that starts when the round in flight is over and its short wait (about 120 ms) has passed, however many ticks
// came meanwhile. The last round always starts after the last tick, so it reads the final data.
export interface RoundCoalescer {
  /** A tick: ask for a round. */
  tick(): void;
  /** Run a waiting round now, as `f` says (the window showing again): nothing happens when none waits. */
  flush(f?: () => void): void;
  /** Is a round asked for and not yet started? */
  pending(): boolean;
  /** Drop what waits (the session closed). */
  stop(): void;
}

export function createRoundCoalescer(o: {
  /** Start a round: re-read what is watched. */
  run(): void;
  /** Is a round (any read of what is watched) still in flight? */
  busy(): boolean;
  /** Call `f` once, the next time nothing is in flight; returns how to take it back. */
  onIdle(f: () => void): () => void;
  /** The wait before a round, in ms (long while the window is hidden). */
  wait(): number;
  set?: (f: () => void, ms: number) => unknown;
  clear?: (h: unknown) => void;
}): RoundCoalescer {
  const set = o.set ?? ((f, ms) => setTimeout(f, ms));
  const clear = o.clear ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let timer: unknown = null;
  let offIdle: (() => void) | null = null;
  let stopped = false;
  const arm = (): void => {
    if (stopped || timer !== null) return;
    timer = set(() => {
      timer = null;
      if (!stopped) o.run();
    }, o.wait());
  };
  const cancel = (): void => {
    if (timer !== null) clear(timer);
    timer = null;
    offIdle?.();
    offIdle = null;
  };
  return {
    tick() {
      if (stopped || timer !== null || offIdle !== null) return;
      if (o.busy()) {
        offIdle = o.onIdle(() => {
          offIdle = null;
          arm();
        });
        return;
      }
      arm();
    },
    flush(f) {
      if (stopped) return;
      const waiting = timer !== null || offIdle !== null;
      cancel();
      if (waiting) (f ?? o.run)();
    },
    pending: () => timer !== null || offIdle !== null,
    stop() {
      stopped = true;
      cancel();
    },
  };
}
