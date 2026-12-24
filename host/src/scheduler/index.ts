// The scheduler (ARCH 1.2): the daemon's clock. Jobs run on an interval or once a day at a fixed time; a job never overlaps itself; a failing job is counted and reported, never fatal.
// The scheduler stamps `lastTickAt` on every tick: the `scheduler` host probe reads it, so a stalled event loop shows up in health. Automations and Journeys have their own
// schedules in their modules; this one runs the host's chores (probes, command queues, idempotency purge, log retention).
import { loopTurn } from "../../../lib/loop-budget.ts";
import type { Logger } from "../../../packages/contracts/src/ctx.ts";

export type Schedule =
  | {
      everyMs: number;
      /** run once as soon as the scheduler starts */
      immediate?: boolean;
      /** never given a stagger phase: the job has to run at its boundary (the schedule tick of the automations: a cron minute is not allowed to fire up to a minute late) */
      exact?: boolean;
    }
  | { daily: { hour: number; minute: number }; utc?: boolean };

export interface JobSpec {
  name: string;
  schedule: Schedule;
  run(): Promise<void> | void;
  /** a run still going after this long is reported as timed out (it keeps running; the next run is skipped until it ends). Default 60 s. */
  timeoutMs?: number;
  /** a run that has not settled after this long is ended as failed ("did not finish"), so the job can start again; its late result is dropped. Default 10 min. */
  abandonAfterMs?: number;
}

export interface JobStatus {
  name: string;
  running: boolean;
  runs: number;
  failures: number;
  skipped: number;
  lastStartedAt: number | null;
  lastMs: number | null;
  lastError: string | null;
  nextAt: number;
}

export interface SchedulerOptions {
  now?: () => number;
  /** how often due jobs are looked for, default 1000 ms */
  tickMs?: number;
  log?: Logger;
  /**
   * Give each job a stable phase of up to STAGGER_MS after its interval (a hash of its name), so the dozens of jobs added at one moment do not all fall due in the same second at every 10-minute
   * boundary (one burst held the loop 2.7 s on a Larkin-sized Space). Off by default: a test with a fake clock wants nextAt to be exactly now + everyMs.
   */
  stagger?: boolean;
  /** called after every run; the daemon turns these into log rows */
  onRun?: (r: { job: string; ok: boolean; ms: number; error?: string }) => void;
}

interface Job {
  spec: JobSpec;
  nextAt: number;
  running: boolean;
  runs: number;
  failures: number;
  skipped: number;
  lastStartedAt: number | null;
  lastMs: number | null;
  lastError: string | null;
  /** the error of the failure streak this job is in, null while it succeeds */
  failing: string | null;
}

const ABANDON_AFTER_MS = 600_000;
/** The longest phase a staggered job gets, in ms: jobs that fall due together are spread over this. */
export const STAGGER_MS = 60_000;

/** A stable number from a job's name (FNV-1a), the same on every start. */
export function nameHash(name: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 0x01000193) >>> 0;
  // FNV leaves similar names in similar places in the low bits: mix them (the murmur3 finaliser) so names that differ in one letter land far apart
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/** The first moment after `after` that is `hour:minute` (local time, or UTC). */
export function nextDaily(after: number, hour: number, minute: number, utc = false): number {
  const d = new Date(after);
  if (utc) d.setUTCHours(hour, minute, 0, 0);
  else d.setHours(hour, minute, 0, 0);
  if (d.getTime() <= after) {
    if (utc) d.setUTCDate(d.getUTCDate() + 1);
    else d.setDate(d.getDate() + 1);
  }
  return d.getTime();
}

export class Scheduler {
  private jobs = new Map<string, Job>();
  private now: () => number;
  private tickMs: number;
  private stagger: boolean;
  private log: Logger | undefined;
  private onRun: NonNullable<SchedulerOptions["onRun"]>;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** set by close() only (the daemon is stopping for good): no job starts after it, not even in a tick that was already running. stop() leaves it alone, so a stopped scheduler can be started again and tick() still runs by hand */
  private closed = false;
  private inflight = new Set<Promise<void>>();
  /** names of the jobs running now (the event-loop lag guard says who was in flight when the loop stalled) */
  runningNames(): string[] {
    return [...this.jobs.values()].filter((j) => j.running).map((j) => j.spec.name);
  }
  lastTickAt: number | null = null;

  constructor(o: SchedulerOptions = {}) {
    this.now = o.now ?? Date.now;
    this.tickMs = o.tickMs ?? 1000;
    this.stagger = o.stagger === true;
    this.log = o.log;
    this.onRun = o.onRun ?? (() => {});
  }

  add(spec: JobSpec): void {
    if (this.jobs.has(spec.name)) throw new Error(`job ${spec.name} is already scheduled`);
    const s = spec.schedule;
    if ("everyMs" in s && !(s.everyMs >= 1)) throw new Error(`job ${spec.name}: everyMs must be at least 1`);
    const t = this.now();
    const phase =
      this.stagger && "everyMs" in s && !s.immediate && !s.exact
        ? nameHash(spec.name) % Math.min(s.everyMs, STAGGER_MS)
        : 0;
    const nextAt =
      "everyMs" in s
        ? s.immediate
          ? t
          : t + s.everyMs + phase
        : nextDaily(t, s.daily.hour, s.daily.minute, s.utc ?? false);
    this.jobs.set(spec.name, {
      spec,
      nextAt,
      running: false,
      runs: 0,
      failures: 0,
      skipped: 0,
      lastStartedAt: null,
      lastMs: null,
      lastError: null,
      failing: null,
    });
  }

  remove(name: string): boolean {
    return this.jobs.delete(name);
  }

  status(): JobStatus[] {
    return [...this.jobs.values()].map((j) => ({
      name: j.spec.name,
      running: j.running,
      runs: j.runs,
      failures: j.failures,
      skipped: j.skipped,
      lastStartedAt: j.lastStartedAt,
      lastMs: j.lastMs,
      lastError: j.lastError,
      nextAt: j.nextAt,
    }));
  }

  async start(): Promise<void> {
    if (this.timer || this.closed) return;
    this.lastTickAt = this.now();
    this.timer = setInterval(() => {
      void this.tick();
    }, this.tickMs);
    this.timer.unref();
    await this.tick();
  }

  /** No job starts from now on (a tick that is running starts no further one). Synchronous, so the daemon calls it the moment it begins to stop; stop() then waits for what is still running. */
  close(): void {
    this.closed = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Stops the timer and waits for the jobs that run. Does not close the scheduler: start() works again and tick() still starts due jobs (the supervisor restarts the unit this way; tests tick by hand). */
  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    // a job a running tick started a moment ago is in the set by now, and one that ends may have been the last: look again until nothing runs
    while (this.inflight.size > 0) await Promise.allSettled([...this.inflight]);
  }

  /** Run every job that is due. Resolves when those runs have finished. Tests call this directly with a fake clock. */
  async tick(): Promise<void> {
    const t = this.now();
    this.lastTickAt = t;
    const started: Promise<void>[] = [];
    for (const j of this.jobs.values()) {
      if (this.closed) break; // stopped meanwhile: the databases are about to close, so no job starts
      if (t < j.nextAt) continue;
      const s = j.spec.schedule;
      if (j.running) {
        j.skipped++;
        j.nextAt = "everyMs" in s ? t + s.everyMs : nextDaily(t, s.daily.hour, s.daily.minute, s.utc ?? false);
        continue;
      }
      j.nextAt = "everyMs" in s ? t + s.everyMs : nextDaily(t, s.daily.hour, s.daily.minute, s.utc ?? false);
      // a turn of the event loop between two jobs that start in the same tick: a request that arrived meanwhile is answered between them, not after all of them
      if (started.length) await loopTurn(); // the server's shared turn: the pumps and the sweeps count their work from the same one
      if (this.closed) break; // the turn above is where a stop arrives: a job started after it would run on closed databases
      started.push(this.runJob(j));
    }
    await Promise.all(started);
  }

  private runJob(j: Job): Promise<void> {
    j.running = true;
    j.lastStartedAt = this.now();
    const t0 = j.lastStartedAt;
    const timeoutMs = j.spec.timeoutMs ?? 60_000;
    const p = (async () => {
      let timedOut = false;
      const watchdog = setTimeout(() => {
        timedOut = true;
        this.log?.warn("scheduler.job_slow", { job: j.spec.name, timeoutMs });
      }, timeoutMs);
      watchdog.unref();
      let abandon: ReturnType<typeof setTimeout> | undefined;
      const limit = j.spec.abandonAfterMs ?? ABANDON_AFTER_MS;
      const ended = new Promise<never>((_, no) => {
        abandon = setTimeout(() => {
          this.log?.warn("scheduler.job_abandoned", { job: j.spec.name, abandonAfterMs: limit });
          no(new Error(`It did not finish within ${limit} ms and was ended.`));
        }, limit);
        abandon.unref();
      });
      ended.catch(() => undefined);
      try {
        const run = Promise.resolve(j.spec.run());
        run.catch(() => undefined); // a failure that arrives after the job was ended is not an unhandled rejection
        await Promise.race([run, ended]);
        j.lastError = timedOut ? `ran longer than ${timeoutMs} ms` : null;
        this.report(j, t0, true);
      } catch (e) {
        j.failures++;
        j.lastError = e instanceof Error ? e.message : String(e);
        this.report(j, t0, false);
      } finally {
        clearTimeout(watchdog);
        clearTimeout(abandon);
        j.running = false;
      }
    })();
    this.inflight.add(p);
    void p.finally(() => this.inflight.delete(p));
    return p;
  }

  private report(j: Job, t0: number, ok: boolean): void {
    j.runs++;
    j.lastMs = this.now() - t0;
    this.onRun({ job: j.spec.name, ok, ms: j.lastMs, ...(ok ? {} : { error: j.lastError ?? "failed" }) });
    // a job that fails the same way every second is logged once per streak; onRun still sees, and counts, every run
    const repeat = !ok && j.failing === j.lastError;
    j.failing = ok ? null : j.lastError;
    if (!ok && !repeat) this.log?.error("scheduler.job_failed", { job: j.spec.name, error: j.lastError });
  }
}
