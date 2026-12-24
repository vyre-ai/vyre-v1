// What a delete for good takes from the record store besides the rows themselves (space.db): the store keeps its own log with the whole row in every change, the copies a device syncs, and cached list
// counts whose keys are the filter that was asked (a mail address, for one). The log keeps each event without its payload (a rebuild reads that as a no-op); the sync rows stay with no fields, so a
// device still gets its delete. Copies outside this file (the Space log, kept answers of requests) are the event log owner\x27s: governance.erase_records.
import { isErased } from "../../../kernel/src/events/compact.ts";
import type { ProjectionHost, Tx } from "../../../kernel/src/store/projection.ts";
import { truncateWalAsync } from "../../../lib/wal.ts";

const PAGE = 500;

function hasTable(tx: Tx, name: string): boolean {
  return tx.get("SELECT 1 AS x FROM sqlite_master WHERE type = \x27table\x27 AND name = ?", name) !== undefined;
}

/** A record deleted for good while still live: the store is told it is gone first, or a device that holds it never hears. */
function tellGone(host: ProjectionHost, tx: Tx, type: string, id: string, at: number): void {
  if (!hasTable(tx, `rt_${type}`)) return;
  const row = tx.get<{ version: number }>(`SELECT version FROM rt_${type} WHERE id = ? AND deleted_at IS NULL`, id);
  if (!row) return;
  host.append({
    type: "record.removed",
    sv: 1,
    trace_id: "5ea1".repeat(8),
    actor: "svc_records",
    vis: "space",
    entity: type,
    entity_id: id,
    payload: { type, id, version: row.version + 1, at },
  });
}

/** Take one record\x27s values out of the store\x27s log, sync copies and counts. Safe to run again, and for a record that is already gone. */
export function forgetRecord(host: ProjectionHost, tx: Tx, type: string, id: string, at: number): void {
  host.store.db.exec("PRAGMA secure_delete = ON");
  tellGone(host, tx, type, id, at);
  for (let after = 0; ; ) {
    const page = host.store.read({ after, limit: PAGE, entity: type, entity_id: id });
    for (const e of page) if (!isErased(e)) host.store.erase(e.seq);
    if (page.length < PAGE) break;
    after = page[page.length - 1]!.seq;
  }
  for (const table of ["sync_changes", "sync_rows"])
    if (hasTable(tx, table)) tx.run(`UPDATE ${table} SET fields = \x27{}\x27 WHERE id = ?`, id);
  if (hasTable(tx, "qx_counts")) tx.run("DELETE FROM qx_counts WHERE type = ?", type);
}

/**
 * The full text index of each type is made again from the rows that stay: FTS5's own `secure-delete` can leave the words of a long text in a live index row, still found under the row's number, and merging or
 * rewriting the file keeps them. The pages freed here and above sit in the write-ahead log until it is folded in; the host then rewrites the file (backup.ts rewriteDatabases).
 */
export async function scrubStore(host: ProjectionHost, tx: Tx, types: Iterable<string>): Promise<void> {
  for (const type of new Set(types)) if (hasTable(tx, `qx_${type}_fts`)) tx.exec(`INSERT INTO "qx_${type}_fts" ("qx_${type}_fts") VALUES ('rebuild')`);
  await truncateWalAsync(host.store.db);
}
