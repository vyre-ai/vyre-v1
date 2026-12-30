// What one saved account does when Claude Code signs in on the server (ticket 732). Its item then holds a marker, not a token: the sign-in itself is Claude Code`s file in the person`s folder, one folder a
// person. A token saved before stays beside the marker until something replaces it.
import { itemUpdate } from "./items.ts";
import { identityOf, liveSignins } from "./signins.ts";
import { hostOf } from "./use.ts";
import { SERVER_SIGNIN_FIELD } from "../../../lib/claude-signin.ts";
import { first, str } from "../projections.ts";
import type { Row, VaultCtx } from "../projections.ts";

export const SIGNIN_KEYS = ["setup_token", "credentials"];

export function holds(ctx: VaultCtx, itemId: string, key: string): boolean {
  const r = first(ctx.db.all(`SELECT "fieldKeys" FROM vault_meta WHERE "id" = ? AND "deleted_at" IS NULL`, itemId));
  try {
    return r !== null && (JSON.parse(str(r, "fieldKeys")) as string[]).includes(key);
  } catch {
    return false;
  }
}

/**
 * A pasted token and a taken-over file never stay side by side: the one just saved is the sign-in, the other is removed (the token would be preferred), and so is the server sign-in, which would win
 * over both. A new server sign-in removes nothing: the saved token stays, so work that can not use the new way yet goes on and nobody is signed out.
 */
export async function dropOtherSignin(ctx: VaultCtx, person: string, itemId: string, fields: unknown[]): Promise<void> {
  const set = new Set((fields as { key: string }[]).map((f) => f.key));
  if (!SIGNIN_KEYS.some((k) => set.has(k))) return;
  const stale = [...SIGNIN_KEYS, SERVER_SIGNIN_FIELD].filter((k) => !set.has(k) && holds(ctx, itemId, k));
  if (stale.length === 0) return;
  await itemUpdate(ctx, { itemId, fieldsRemove: stale });
  if (stale.includes(SERVER_SIGNIN_FIELD)) await hostOf()?.signin?.signOut?.(person);
}

/** A person has one server folder, so only the account just signed in keeps the marker: another account of theirs would otherwise run as this one. */
export async function oneServerSignin(ctx: VaultCtx, person: string, providerKey: string, keep: string): Promise<void> {
  for (const p of liveSignins(ctx, person, providerKey))
    if (str(p, "id") !== keep && holds(ctx, str(p, "itemId"), SERVER_SIGNIN_FIELD)) {
      // an item keeps at least one field: one that had nothing else says it is signed out, and reads "Sign in again"
      const bare = !SIGNIN_KEYS.some((k) => holds(ctx, str(p, "itemId"), k));
      const fieldsSet = bare ? [{ key: "signed_out", value: "1", secret: false }] : undefined;
      await itemUpdate(ctx, { itemId: str(p, "itemId"), fieldsRemove: [SERVER_SIGNIN_FIELD], ...(fieldsSet ? { fieldsSet } : {}) });
    }
}

/**
 * Is this saved row the account just signed in to. The two ways of signing in to Claude name an account differently (its number, or its email), so where one of them is the server`s, the same email in
 * the same organization is the same account.
 */
export function sameAccount(ctx: VaultCtx, p: Row, who: { id: string; label?: string }, onServer: boolean): boolean {
  const had = identityOf(ctx, str(p, "id"));
  if (had?.id === who.id) return true;
  const org = (id: string): string => /\/org:.*$/.exec(id)?.[0] ?? "";
  if (!had?.label || had.label !== who.label || org(had.id) !== org(who.id)) return false;
  return onServer || holds(ctx, str(p, "itemId"), SERVER_SIGNIN_FIELD);
}

export function setSigninEnds(ctx: VaultCtx, providerId: string, ends: number | undefined): void {
  ctx.db.run(`DELETE FROM vault_signin_ends WHERE "providerId" = ?`, providerId);
  if (ends !== undefined) ctx.db.run(`INSERT INTO vault_signin_ends ("providerId", "at") VALUES (?, ?)`, providerId, ends);
}

/** What a screen reads off an account that runs on the server`s sign-in: when it ends. A token saved since is the sign-in again, so it says nothing then. */
export function signInEnds(ctx: VaultCtx, p: Row): { signInEndsAt?: number } {
  const r = first(ctx.db.all(`SELECT "at" FROM vault_signin_ends WHERE "providerId" = ?`, str(p, "id")));
  return r && holds(ctx, str(p, "itemId"), SERVER_SIGNIN_FIELD) ? { signInEndsAt: Number(r["at"]) } : {};
}
