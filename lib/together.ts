/**
 * Save and announce in one step: `fn` writes a row and emits what tells the others of it, and either all of it is kept or none. The host keeps what a call still has to announce in the same database
 * (host/src/daemon/owed-events.ts), so a server killed at any moment leaves no message or task that nobody is told of. `fn` may not wait for anything.
 */
export function together<T>(ctx: { db: { batch?<R>(fn: () => R): R } }, fn: () => T extends Promise<unknown> ? never : T): T {
  return ctx.db.batch ? ctx.db.batch(fn) : fn();
}
