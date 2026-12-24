// Limits at the door (K9, KERNEL law 7): money is reserved before a model step or a paid tool runs, and settled to what it really cost after. The step asks for its worst case (the ceiling);
// the door adds the ceiling to what is already used and to what other steps have reserved and not yet settled, and refuses the step when the total passes the budget. Two steps that start at once
// therefore cannot both spend the last of a budget: each one's reservation is in before either reads the used figure, so of two steps that race, the later one is refused.
//
// A step belongs to a project, or to none: a step with no project counts against the Space's budget, which every step counts against anyway (a project's spend is also the Space's).
// The used figure and the budget come from ports the host binds to the ledger (the engine's cost rows and its spend caps); this file holds the reservations and the arithmetic, in micro-dollars.
//
// Every doubtful figure fails closed: a limit, a used figure or a ceiling that is not a finite number throws, and the step does not run. A hold never becomes free money: a step that hangs is charged at its
// ceiling when its hold expires, a cost that cannot be written keeps its hold, and the project a step is charged to is the one it was reserved under.

export interface BudgetHit {
  scope: string;
  /** what the caller said this step belongs to (a thread id), so the ask can name it; the door does not read it */
  ref?: string;
  /** the person the step runs for, so the ask can read what only they may read */
  who?: string;
  used: number;
  reserved: number;
  ceiling: number;
  limit: number;
  /** the words for the refusal, when the source gave its own */
  say?: string;
}

export interface BudgetSource {
  /** Settled spend of the scope in the current period, in micro-dollars (the engine's cost rows). */
  used(scope: string, who?: string): number | Promise<number>;
  /** The budget of the scope in micro-dollars, or null when it has none. */
  limit(scope: string, who?: string): number | null | Promise<number | null>;
  /** The door refused a step: one ask for the owner, once per limit value (raising the limit makes a new one). The source keeps it to one. It may answer with the words for the refusal. */
  asked?(hit: BudgetHit): string | void | Promise<string | void>;
  /** A hold ran out its life with no settle (a hung or lost step): write its cost at the ceiling, to the project it was reserved under. If this throws, the hold is kept and tried again. Without it an expired hold stays. */
  charge?(a: { project: string | null; micros: number; ref?: string; who?: string }): void | Promise<void>;
}

export interface Reservation {
  ok: true;
  /** The project this step was reserved under (null: the Space). The cost row is stamped with this one, never with a project looked up later. */
  project: string | null;
  /** The step ended: `record(actual, project)` writes its real cost where `used` reads it, and the hold is let go only after it has. If `record` throws the hold stays and the error is raised; call settle again to retry,
   * or the hold is charged at its ceiling when it expires. A negative or non-finite actual is taken as the ceiling. Returns what the step cost beyond its ceiling (0 when within it). */
  settle(actualMicros: number, record?: (actualMicros: number, project: string | null) => unknown): Promise<number>;
  /** The step ended with nothing spent (it failed before any output): the hold is let go. */
  release(): void;
}
export interface Refused {
  ok: false;
  hit: BudgetHit;
}

export interface Budget {
  /** Reserve `ceilingMicros` for one step. Only a ceiling of exactly 0 (a plan, a price not known) reserves nothing and is never refused; anything that is not a finite number >= 0 throws. */
  reserve(a: { project: string | null; ceilingMicros: number; lifeMs?: number; ref?: string; who?: string; /** more scopes this step counts against (a person's day, an agent's month) */ also?: readonly string[] }): Promise<Reservation | Refused>;
  /** What is held and not yet settled in a scope. */
  open(scope: string): number;
  /** Charge every hold past its life at its ceiling and let it go. Run before each reserve; the host may also run it on a timer. */
  sweep(): Promise<void>;
}

export const SPACE_SCOPE = "space";
export const projectScope = (id: string): string => `project:${id}`;
/** A hold lives as long as the step's own timeout, never longer than this. */
export const MAX_HOLD_MS = 30 * 60_000;

export class BudgetError extends Error {}

/** The words for a refusal, for a person: what the budget is and that raising it lets work go on. */
export function budgetLine(hit: BudgetHit): string {
  const money = (m: number) => `$${(m / 1_000_000).toFixed(2)}`;
  const who = hit.scope === SPACE_SCOPE ? "This Space's" : "This project's";
  return `${who} budget of ${money(hit.limit)} would be passed (${money(hit.used)} used or held, ${money(hit.ceiling)} needed for the next step). Raise it to go on.`;
}

interface Hold {
  micros: number;
  project: string | null;
  ref?: string;
  who?: string;
  scopes: string[];
  expiresAt: number;
  /** the real cost, once settle has it and cannot write it yet */
  actual?: number;
  /** the sweep wrote its ceiling as the cost: a late settle must not write it again */
  charged?: boolean;
  /** what the sweep wrote */
  chargedMicros?: number;
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

export function createBudget(source: BudgetSource, clock: { now(): number }): Budget {
  const held = new Map<string, Map<symbol, Hold>>();
  const sum = (scope: string): number => {
    let n = 0;
    for (const v of held.get(scope)?.values() ?? []) n += v.micros;
    return n;
  };
  // what was held before this one and is still open, then this one: holds count in the order they went in, so of two steps that start together the first is judged alone and the second after it
  const through = (scope: string, id: symbol): number => {
    let n = 0;
    for (const [k, v] of held.get(scope) ?? []) {
      n += v.micros;
      if (k === id) break;
    }
    return n;
  };
  const drop = (id: symbol, hold: Hold): void => {
    for (const s of hold.scopes) held.get(s)?.delete(id);
  };
  const sweeping = { on: false };
  async function sweep(): Promise<void> {
    if (sweeping.on) return;
    sweeping.on = true;
    try {
      const t = clock.now();
      const seen = new Set<symbol>();
      for (const m of held.values())
        for (const [id, hold] of [...m]) {
          if (seen.has(id) || hold.expiresAt > t) continue;
          seen.add(id);
          if (!source.charge) continue; // nothing can write it: the hold stays rather than become free
          try {
            const micros = Math.max(hold.micros, hold.actual ?? 0);
            await source.charge({ project: hold.project, micros, ...(hold.ref !== undefined ? { ref: hold.ref } : {}), ...(hold.who !== undefined ? { who: hold.who } : {}) });
            hold.chargedMicros = micros;
            hold.charged = true;
            drop(id, hold);
          } catch {
            continue; // the hold stays and is tried again at the next sweep
          }
        }
    } finally {
      sweeping.on = false;
    }
  }
  return {
    open: sum,
    sweep,
    async reserve({ project, ceilingMicros, lifeMs, ref, who, also = [] }) {
      if (!finite(ceilingMicros) || ceilingMicros < 0) throw new BudgetError(`a step's ceiling must be a finite number of micro-dollars, 0 or more (got ${String(ceilingMicros)})`);
      // the Space is an explicit null; a project is an id. An undefined (a thread nobody knows) is not a silent "no project": the project cap would be skipped (b3 K9-9)
      if (project !== null && (typeof project !== "string" || project === "")) throw new BudgetError(`a step's project must be an id or an explicit null for the Space (got ${String(project)})`);
      if (lifeMs !== undefined && (!finite(lifeMs) || lifeMs <= 0)) throw new BudgetError(`a hold's life must be a finite number of milliseconds (got ${String(lifeMs)})`);
      if (ceilingMicros === 0) return { ok: true, project, settle: async (a, record) => (await record?.(finite(a) && a >= 0 ? a : 0, project), 0), release() {} };
      await sweep();
      const id = Symbol("reservation");
      const scopes = [...new Set([...(project === null ? [] : [projectScope(project)]), SPACE_SCOPE, ...also])];
      const hold: Hold = { micros: ceilingMicros, project, ...(ref !== undefined ? { ref } : {}), ...(who !== undefined ? { who } : {}), scopes, expiresAt: clock.now() + Math.min(lifeMs ?? MAX_HOLD_MS, MAX_HOLD_MS) };
      // the hold goes in first, then the figures are read: a step that starts at the same moment is judged after this one, and the second is refused rather than both let through
      for (const s of scopes) (held.get(s) ?? held.set(s, new Map()).get(s)!).set(id, hold);
      let hit: BudgetHit | null = null;
      try {
        for (const s of scopes) {
          const limit = await source.limit(s, who);
          if (limit !== null && (!finite(limit) || limit < 0)) throw new BudgetError(`the budget of ${s} is not a number (${String(limit)})`);
          if (limit === null) continue;
          // the held figure is read before the used one: a step that settles between the two reads shows in one of them (counted twice, never missed)
          const reserved = through(s, id);
          const used = await source.used(s, who);
          if (!finite(used) || used < 0) throw new BudgetError(`the spend of ${s} is not a number (${String(used)})`);
          if (used + reserved > limit) {
            hit = { scope: s, used, reserved: reserved - ceilingMicros, ceiling: ceilingMicros, limit, ...(ref !== undefined ? { ref } : {}), ...(who !== undefined ? { who } : {}) };
            break;
          }
        }
      } catch (e) {
        drop(id, hold);
        throw e;
      }
      if (hit !== null) {
        drop(id, hold);
        const say = await source.asked?.(hit);
        return { ok: false, hit: say ? { ...hit, say } : hit };
      }
      let done = false;
      return {
        ok: true,
        project,
        async settle(actualMicros, record) {
          if (done) return 0;
          // an actual that is not a finite number >= 0 is not believed: the step is charged its ceiling
          const actual = finite(actualMicros) && actualMicros >= 0 ? actualMicros : ceilingMicros;
          hold.actual = actual;
          if (hold.charged) {
            // the sweep already wrote this hold's cost (at its ceiling): what the step cost beyond that is written now, as its own row on the same project, and kept as a hold until it is
            const over = Math.max(0, actual - (hold.chargedMicros ?? ceilingMicros));
            if (over > 0) {
              const late: Hold = { micros: over, project, scopes, expiresAt: clock.now() + MAX_HOLD_MS };
              for (const s of scopes) (held.get(s) ?? held.set(s, new Map()).get(s)!).set(id, late);
              await record?.(over, project); // if this throws the overage stays held and settle can be called again
              drop(id, late);
            }
            done = true;
            return Math.max(0, actual - ceilingMicros);
          }
          await record?.(actual, project); // If this throws the hold stays, with the figure, and the error goes up
          done = true;
          drop(id, hold);
          return Math.max(0, actual - ceilingMicros);
        },
        release() {
          if (done) return;
          // a step whose real cost is known but could not be written is not "nothing spent": its hold stays, and is charged when it expires
          if (hold.actual !== undefined) return;
          done = true;
          drop(id, hold);
        },
      };
    },
  };
}
