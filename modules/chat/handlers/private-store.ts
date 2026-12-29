// @reads /modules/chat/migrations/0002_private.sql
// The tables of a sealed chat and the one question "is this chat sealed, and whose is it". Its own file so that a caller who only asks does not load private.ts, and with it the whole posting code.
import { readFileSync } from "node:fs";
import { ensure } from "../projections.ts";
import type { Db } from "../projections.ts";

// ---- schema -----------------------------------------------------------------------------------------------------------------------------------------

const SCHEMA = readFileSync(new URL("../migrations/0002_private.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const ready = new WeakSet<object>();

/** The tables of this packet. One cheap probe per handle. */
export function ensurePrivate(db: Db): void {
  ensure(db);
  if (ready.has(db)) return;
  try {
    db.all("SELECT thread FROM chat_private WHERE thread = ?", "probe");
    db.all("SELECT id FROM chat_private_turn WHERE id = ?", "probe");
  } catch {
    for (const stmt of SCHEMA) db.run(stmt);
  }
  ready.add(db);
}

export interface SealedRow {
  thread: string;
  owner: string;
  keyId: string;
  sealedAt: number;
}
export function sealedBy(db: Db, thread: string): SealedRow | null {
  const r = (
    db.all("SELECT thread, owner, keyId, sealedAt FROM chat_private WHERE thread = ?", thread) as Array<
      Record<string, unknown>
    >
  )[0];
  return r
    ? {
        thread: String(r["thread"]),
        owner: String(r["owner"]),
        keyId: String(r["keyId"]),
        sealedAt: Number(r["sealedAt"]),
      }
    : null;
}
