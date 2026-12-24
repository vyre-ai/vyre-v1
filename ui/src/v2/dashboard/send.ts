// Changes go to the server one at a time, in the order they were made. A change that does not get there is taken back and said.

export interface Sender {
  /** `missed` runs when it did not get there and later changes are already on their way. */
  send(name: string, input: unknown, then: () => void | Promise<void>, missed?: () => void): void;
  /** Waits for the changes on their way, then says how many were ever made. */
  settled(): Promise<number>;
  /** True when a change was made after `seen`, or one is still on its way. */
  since(seen: number): boolean;
  /** The server holds what is on screen now. */
  keep(): void;
}

const NOT_SHOWN = { sentence: "Your last change was not saved, so nothing was shown to everyone. Try again." };

export function sender<S>(act: (name: string, input: unknown) => Promise<unknown>, now: () => S, back: (kept: S) => void, say: (e: unknown) => void): Sender {
  let queue: Promise<unknown> = Promise.resolve();
  let pending = 0;
  let changes = 0;
  // a change that did not get there is still on screen, waiting for a later one to carry it
  let lost = false;
  let kept = now();
  return {
    send(name, input, then, missed) {
      changes++;
      pending++;
      const after = now();
      // publishing carries no page: it must not go out after a change that was lost
      const publishing = name === "dashboard.publish";
      queue = queue.then(async () => {
        try {
          if (publishing && lost) throw NOT_SHOWN;
          await act(name, input);
          kept = after;
          lost = false;
          pending--;
          // not awaited: reading waits for the queue, so awaiting it here would never end
          void then();
        } catch (e) {
          pending--;
          if (pending > 0) {
            // a later change carries the whole page, this one included
            if (publishing) {
              missed?.();
              say(e);
            } else lost = true;
            return;
          }
          lost = false;
          back(kept);
          say(e);
        }
      });
    },
    settled: async () => {
      await queue;
      return changes;
    },
    since: (seen) => seen !== changes || pending > 0,
    keep: () => {
      kept = now();
    },
  };
}
