// Who first wrote a value that a person only moved: a merge takes it from another record, an earlier version is brought back. The write itself is that person's, but they did not write the value, and who
// wrote it can decide what it opens (the lead of a project, modules/projects/handlers/folders.ts leadByPerson). Kept under the clock of the write, so the next write of the field ends it.
import type { Tx } from "../../../kernel/src/store/projection.ts";

const TABLE = `CREATE TABLE IF NOT EXISTS records_kept_writers (
  type TEXT NOT NULL, id TEXT NOT NULL, field TEXT NOT NULL, hlc TEXT NOT NULL, actor TEXT NOT NULL, PRIMARY KEY (type, id, field, hlc)
)`;
const ready = new WeakSet<object>();
function ensure(tx: Tx): void {
  if (ready.has(tx as unknown as object)) return;
  tx.exec(TABLE);
  ready.add(tx as unknown as object);
}

/** The clock and the actor of the last write of a field; undefined before the first record of a type. */
export function lastWrite(tx: Tx, type: string, id: string, field: string): { hlc: string; actor: string } | undefined {
  try {
    return tx.get<{ hlc: string; actor: string }>(`SELECT hlc, actor FROM "rt_${type}__fm" WHERE id = ? AND field = ?`, id, field);
  } catch {
    return undefined;
  }
}

export function keptWriter(tx: Tx, type: string, id: string, field: string, hlc: string): string | undefined {
  ensure(tx);
  return tx.get<{ actor: string }>(
    "SELECT actor FROM records_kept_writers WHERE type = ? AND id = ? AND field = ? AND hlc = ?",
    type,
    id,
    field,
    hlc,
  )?.actor;
}

/** Keep `actor` as the writer of the value the field holds now, or under the name given in `at`. */
export function keepWriter(tx: Tx, type: string, id: string, field: string, actor: string, at?: string): void {
  ensure(tx);
  const hlc = at ?? lastWrite(tx, type, id, field)?.hlc;
  if (hlc === undefined) return;
  tx.run(
    "INSERT OR REPLACE INTO records_kept_writers (type, id, field, hlc, actor) VALUES (?, ?, ?, ?, ?)",
    type,
    id,
    field,
    hlc,
    actor,
  );
}

/**
 * After a value was moved by merging, undoing or bringing back a version: a person who moved it leaves its writer as the one who did write it. Anyone else who moved it is its writer now, so an agent
 * can not hand out again a choice a person once made and took back.
 */
export function keepMovedValue(tx: Tx, type: string, id: string, field: string, writer: string): void {
  if (lastWrite(tx, type, id, field)?.actor.startsWith("usr_")) keepWriter(tx, type, id, field, writer);
}
