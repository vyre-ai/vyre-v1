// Quick presses on one choice: one change is on its way at a time, and the last press wins. Sent side by side they can land in any order, and a screen would say closed while the thing is open.

/** What the screen shows now: the last press while it is on its way (`saving`), then what the server has taken. */
export type Report<T> = (value: T, saving: boolean, failed: boolean) => void;

export function lastPressWins<T>() {
  interface Job {
    want: T;
    presses: number;
    report: Report<T>;
  }
  const jobs = new Map<string, Job>();
  return {
    /** The value still on its way for this key, for a screen opened meanwhile. */
    pending: (key: string): T | undefined => jobs.get(key)?.want,
    /** `read` asks the server what it has; `unsure` is shown when even that fails, so take the most open value: never claim closed without knowing. */
    set(key: string, next: T, server: { send(value: T): Promise<unknown>; read(): Promise<T>; unsure: T }, report: Report<T>): void {
      const busy = jobs.get(key);
      const job: Job = busy ?? { want: next, presses: 0, report };
      job.want = next;
      job.presses += 1;
      job.report = report;
      report(next, true, false);
      if (busy) return;
      jobs.set(key, job);
      void (async () => {
        let has = server.unsure;
        let failed = false;
        for (;;) {
          const sending = job.want;
          const at = job.presses;
          const taken = await server.send(sending).then(
            () => true,
            () => false,
          );
          if (taken) {
            has = sending;
            failed = false;
            if (job.want === sending) break;
            continue;
          }
          // the answer may be lost after the server took it, so what it has is not known
          if (job.presses !== at) continue;
          const real = await server.read().then(
            (value) => value,
            () => undefined,
          );
          if (job.presses !== at) continue;
          has = real ?? server.unsure;
          failed = real !== sending;
          break;
        }
        jobs.delete(key);
        job.report(has, false, failed);
      })();
    },
  };
}
