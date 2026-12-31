// Idempotent effects (0.6 kernel/core/idem.js, now durable). The key is scoped to the principal and the capability; a repeated key returns the first result and runs nothing; the
// same key with different input is a conflict, never a quiet second write; a failure frees the key. Two callers racing on one key share one run.
import { canonical } from "../../../lib/canonical.ts";
import { LogError } from "../log/errors.ts";
import { sha256Hex } from "../log/hash.ts";
import type { IdemRecord } from "./table.ts";

export { IdempotencyTable, IDEM_TTL_MS } from "./table.ts";
export type { IdemRecord } from "./table.ts";

/** Where records live: the db worker in production (LogClient.idemBackend), a table directly in tests. */
export interface IdemBackend {
  get(key: string): Promise<IdemRecord | null> | IdemRecord | null;
  put(key: string, principal: string, cap: string, rec: IdemRecord): Promise<unknown> | unknown;
  /** Replace a stored hold with the finished result. Optional: a backend without it keeps the hold. */
  settle?(key: string, principal: string, cap: string, rec: IdemRecord): Promise<unknown> | unknown;
  /** Delete a record that is still `started` (the call failed before it could have taken effect). Optional: with `settle`, a backend that has both keeps the key before the call. */
  release?(key: string): Promise<unknown> | unknown;
  /** The keys left started and not yet expired, for a person to look at. */
  started?(now: number): Promise<Array<{ key: string; principal: string; cap: string; at: number }>> | Array<{ key: string; principal: string; cap: string; at: number }>;
}

/**
 * A handler throws this, wrapping the error it means to raise, only when it is certain nothing left the Space and nothing changed: for example a connection refused before any
 * bytes were written. The key is then freed and the repeat may run. Any other error after the handler was called leaves the key started: the call may have run.
 */
export class NoEffect extends Error {
  readonly inner: unknown;
  constructor(inner: unknown) {
    super(inner instanceof Error ? inner.message : "nothing was done");
    this.name = "NoEffect";
    this.inner = inner;
  }
}

const NO_EFFECT_MARK = Symbol.for("vyre.no_effect");
/**
 * The same promise as NoEffect for a handler that has already built the error it will throw, and whose callers read that error (a mail send that records why it failed): the error is
 * marked and returned as it is, so nothing that inspects it changes. Mark it only where it is certain nothing left.
 */
export function noEffect<T extends object>(e: T): T {
  (e as Record<symbol, unknown>)[NO_EFFECT_MARK] = true;
  return e;
}
export const isMarkedNoEffect = (e: unknown): boolean =>
  typeof e === "object" && e !== null && (e as Record<symbol, unknown>)[NO_EFFECT_MARK] === true;

const NOTHING_LEFT = Symbol.for("vyre.nothing_left");
/**
 * What the door says of one call when it hands its error on: the call was refused before its handler ran, or the handler promised it with NoEffect. A handler that gets this from a call
 * inside it knows only about that call. It makes the promise its own, with noEffect, only when that call was the whole act.
 */
export function sayNothingLeft<T extends object>(e: T): T {
  (e as Record<symbol, unknown>)[NOTHING_LEFT] = true;
  return e;
}
export const nothingLeft = (e: unknown): boolean =>
  typeof e === "object" && e !== null && (e as Record<symbol, unknown>)[NOTHING_LEFT] === true;

/** What a key holds between the start of a call and its end. */
export const STARTED = Object.freeze({ $state: "started" });
export const isStarted = (r: unknown): boolean =>
  r !== null && typeof r === "object" && (r as { $state?: unknown }).$state === "started";

export function createIdempotency(backend: IdemBackend) {
  const inflight = new Map<string, { hash: string; p: Promise<unknown> }>();
  return Object.freeze({
    /** `keep`: what of the result is stored for a repeat (default all of it); the first caller still gets the whole result. */
    async once<T>(
      principal: string,
      cap: string,
      key: string | undefined | null,
      input: unknown,
      run: (began: () => void) => Promise<T>,
      keep?: (result: T) => unknown,
      opts?: { dedupesByKey?: boolean },
    ): Promise<T> {
      if (key === undefined || key === null) return run(() => undefined);
      if (typeof key !== "string" || !key || key.length > 200)
        throw new LogError("bad_key", "an idempotency key is a short text");
      const k = `${principal}|${cap}|${key}`;
      const hash = sha256Hex(canonical(input ?? null));
      const running = inflight.get(k);
      if (running) {
        if (running.hash !== hash) throw new LogError("idem_conflict", "that key was used for different input");
        return running.p as Promise<T>;
      }
      const p = (async () => {
        const had = await backend.get(k);
        // K8, the key before the call: where the backend can settle and release, the key is written as `started` before the effect begins and replaced by the result after
        const reserving = backend.settle !== undefined && backend.release !== undefined;
        let again = false;
        if (had) {
          if (had.hash !== hash) throw new LogError("idem_conflict", "that key was used for different input");
          if (!isStarted(had.result)) return had.result as T;
          // started and never finished: the effect may have happened. A target that dedupes by key is asked again with the same key; any other is not asked, a person checks.
          if (opts?.dedupesByKey !== true)
            throw new LogError("may_have_run", "that call began and never finished, so it may have taken effect");
          again = true;
        }
        if (reserving && !again) await backend.put(k, principal, cap, { hash, result: STARTED });
        let result: T;
        let began = false;
        try {
          result = await run(() => {
            began = true;
          });
        } catch (e) {
          // K8: once the handler has been called, an error leaves the key started: a timeout, an abort or a failed write after the send must not let the same key run again. It is freed
          // only when the door refused before the handler (validation, grant, rate, gate hold) or the handler says, with NoEffect, that it is certain nothing left.
          if (reserving && !again && (!began || e instanceof NoEffect || isMarkedNoEffect(e))) await backend.release!(k);
          throw e;
        }
        const kept = result === undefined ? null : keep ? keep(result) : result;
        const rec = { hash, result: kept === undefined ? null : kept };
        if (reserving) await backend.settle!(k, principal, cap, rec);
        else await backend.put(k, principal, cap, rec);
        return result;
      })();
      inflight.set(k, { hash, p });
      try {
        return await p;
      } finally {
        inflight.delete(k);
      }
    },
    /** The keys left started (a call that began and never said how it ended), newest last: what a person is asked to look at. */
    async started(now: number): Promise<Array<{ key: string; principal: string; cap: string; at: number }>> {
      return backend.started ? await backend.started(now) : [];
    },
    /** Free one key a person has looked at (the full key a started listing gave). A finished key is left alone. */
    async clearStarted(fullKey: string): Promise<boolean> {
      return backend.release ? Boolean(await backend.release(fullKey)) : false;
    },
    async settle(
      principal: string,
      cap: string,
      key: string | undefined | null,
      input: unknown,
      result: unknown,
    ): Promise<void> {
      if (!backend.settle || key === undefined || key === null) return;
      if (typeof key !== "string" || !key || key.length > 200)
        throw new LogError("bad_key", "an idempotency key is a short text");
      const k = `${principal}|${cap}|${key}`;
      const hash = sha256Hex(canonical(input ?? null));
      await backend.settle(k, principal, cap, { hash, result: result === undefined ? null : result });
    },
  });
}
