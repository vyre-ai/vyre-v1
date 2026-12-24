// Quick presses on one choice: one change is on its way at a time, and the last press wins. Sent side by side they can land in any order, and a screen would say closed while the thing is open.

/** What the screen shows now: the last press while it is on its way (`saving`), then what the server has taken. */
export type Report<T> = (value: T, saving: boolean, failed: boolean) => void;

export function lastPressWins<T>() {
  const jobs = new Map<string, { want: T; report: Report<T> }>();
  return {
    /** The value still on its way for this key, for a screen opened meanwhile. */
    pending: (key: string): T | undefined => jobs.get(key)?.want,
    set(key: string, next: T, was: T, send: (value: T) => Promise<unknown>, report: Report<T>): void {
      const busy = jobs.get(key);
      const job = busy ?? { want: next, report };
      job.want = next;
      job.report = report;
      report(next, true, false);
      if (busy) return;
      jobs.set(key, job);
      void (async () => {
        let has = was;
        let failed = false;
        for (;;) {
          const sending = job.want;
          try {
            await send(sending);
            has = sending;
            failed = false;
          } catch {
            failed = job.want === sending;
          }
          if (failed || job.want === has) break;
        }
        jobs.delete(key);
        job.report(has, false, failed);
      })();
    },
  };
}
