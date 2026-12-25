// The number of a sign-in: the same across every renewal the program makes of it, new when the person signs in again. Two replies of one person share the sign-in files, so the engine needs it to tell a
// renewal (keep the newer files) from another sign-in (never carry the files over). It is random, says nothing about the sign-in, and only the host reads it.
import { randomHex } from "../../../kernel/src/log/hash.ts";
import type { VaultDb } from "../projections.ts";

const table = (db: VaultDb): void => {
  db.run(`CREATE TABLE IF NOT EXISTS vault_signin_no ("itemId" TEXT PRIMARY KEY, "no" TEXT NOT NULL)`);
};

/** The person signed in again: a new number. */
export function newSigninNo(db: VaultDb, itemId: string): string {
  table(db);
  const no = randomHex(12);
  db.run(`DELETE FROM vault_signin_no WHERE "itemId" = ?`, itemId);
  db.run(`INSERT INTO vault_signin_no ("itemId", "no") VALUES (?, ?)`, itemId, no);
  return no;
}

/** The number of the sign-in an item holds; an item saved before numbers were given gets one now. */
export function signinNoOf(db: VaultDb, itemId: string): string {
  table(db);
  const [r] = db.all(`SELECT "no" FROM vault_signin_no WHERE "itemId" = ?`, itemId) as { no?: unknown }[];
  return typeof r?.no === "string" ? r.no : newSigninNo(db, itemId);
}

/**
 * One at a time per item: a sign-in being saved, a renewal being saved, and the read a reply starts from. Each save decides on what the one before it saved, and a read never falls in the middle of one,
 * so it never gets one sign-in's files with another's number.
 */
const saving = new Map<string, Promise<unknown>>();
export async function inLine<T>(itemId: string, work: () => Promise<T>): Promise<T> {
  const run = (saving.get(itemId) ?? Promise.resolve()).then(work, work);
  saving.set(itemId, run);
  try {
    return await run;
  } finally {
    if (saving.get(itemId) === run) saving.delete(itemId);
  }
}
