// Wrong passwords and codes. They count per person AND per place they come from: a stranger who guesses locks out the place they guess from, not the person. A device that is signed in keeps its
// own count. A place the person signed in from before is known; all other places share one ceiling an hour, so guessing from very many addresses stops too.
import type { Account, IdentityCtx } from "./projections.ts";
import { currentSessionId } from "./projections.ts";

export const LOCK_AFTER = 5;
/** Wrong tries an hour from places never signed in from. A code is only asked after the right password, so far fewer wrong ones are honest. */
export const CEILING = { password: 100, code: 20 } as const;
export type Guess = keyof typeof CEILING;
/** The caller at this computer: the hash daemon/preauth.ts gives 127.0.0.1 (a test holds the two equal). */
export const AT_COMPUTER = "12ca17b49af22894";
const HOUR = 3_600_000;
const FORGET_STRANGER = 24 * HOUR;
const FORGET_KNOWN = 90 * 24 * HOUR;

type Tries = { fails: number; locked_until: number; last_ok: number };

function sourceOf(ctx: IdentityCtx, a: Account): { id: string; signedIn: boolean } {
  const p = ctx.principal;
  if (p?.kind === "person" && p.id === a.person_id)
    return { id: `session:${currentSessionId(ctx, a.person_id) ?? ""}`, signedIn: true };
  return { id: p ? p.id.replace(/^act_(?:anon|pending)_/, "") : "unknown", signedIn: false };
}
const triesOf = (ctx: IdentityCtx, a: Account, source: string): Tries | undefined =>
  ctx.db.all(
    `SELECT fails, locked_until, last_ok FROM identity_tries WHERE person_id = ? AND source = ?`,
    a.person_id,
    source,
  )[0] as Tries | undefined;
const totalOf = (ctx: IdentityCtx, a: Account, guess: Guess): { fails: number; since: number } => {
  const t = ctx.db.all(
    `SELECT fails, since FROM identity_try_totals WHERE person_id = ? AND kind = ?`,
    a.person_id,
    guess,
  )[0] as { fails: number; since: number } | undefined;
  return t && ctx.now() - t.since < HOUR ? t : { fails: 0, since: ctx.now() };
};
const underCeiling = (s: { id: string; signedIn: boolean }, t: Tries | undefined): boolean =>
  !s.signedIn && s.id !== AT_COMPUTER && !t?.last_ok;
const save = (ctx: IdentityCtx, a: Account, source: string, t: Tries): void => {
  ctx.db.run(
    `INSERT OR REPLACE INTO identity_tries (person_id, source, fails, locked_until, last_ok, last_at) VALUES (?, ?, ?, ?, ?, ?)`,
    a.person_id,
    source,
    t.fails,
    t.locked_until,
    t.last_ok,
    ctx.now(),
  );
};

/** May this place not try for this person now? `guess` is what it is about to try; null when a provider already proved who it is, so there is nothing to guess. */
export function isLocked(ctx: IdentityCtx, a: Account, guess: Guess | null): boolean {
  const s = sourceOf(ctx, a);
  const t = triesOf(ctx, a, s.id);
  if (t && t.locked_until > ctx.now()) return true;
  return guess !== null && underCeiling(s, t) && totalOf(ctx, a, guess).fails >= CEILING[guess];
}

/** Count one wrong try. Reads and writes in one go, so tries that ran side by side are all counted. */
export function countFail(ctx: IdentityCtx, a: Account, guess: Guess): void {
  const now = ctx.now();
  ctx.db.run(`DELETE FROM identity_tries WHERE last_at < ? AND last_ok = 0`, now - FORGET_STRANGER);
  ctx.db.run(`DELETE FROM identity_tries WHERE last_at < ?`, now - FORGET_KNOWN);
  const s = sourceOf(ctx, a);
  const t = triesOf(ctx, a, s.id);
  const fails = (t?.fails ?? 0) + 1;
  save(ctx, a, s.id, {
    fails,
    locked_until: fails >= LOCK_AFTER ? now + Math.min(15 * 60_000, 15_000 * 2 ** (fails - LOCK_AFTER)) : 0,
    last_ok: t?.last_ok ?? 0,
  });
  if (!underCeiling(s, t)) return;
  const total = totalOf(ctx, a, guess);
  ctx.db.run(
    `INSERT OR REPLACE INTO identity_try_totals (person_id, kind, fails, since) VALUES (?, ?, ?, ?)`,
    a.person_id,
    guess,
    total.fails + 1,
    total.since,
  );
}

/** The person proved themselves here: this place starts at zero and is known from now on. Other places keep their count. */
export function clearFails(ctx: IdentityCtx, a: Account): void {
  save(ctx, a, sourceOf(ctx, a).id, { fails: 0, locked_until: 0, last_ok: ctx.now() });
}
