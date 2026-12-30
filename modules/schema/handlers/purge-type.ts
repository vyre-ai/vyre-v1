// What a dropped type leaves in the Space file besides its table (dropped at once) and the log: its full text index, the current copy of every row kept for synced devices, and cached list counts. None of
// them goes with the table, so the purge takes them out when the restore window ends. A type purged before this existed still has its index, and is found by it.
import { realClock } from "../../../kernel/src/clock/index.ts";
import type { SchemaDeps } from "../projections.ts";

const ms = (): number => realClock.monotonic!();
const NAME = /^[a-z][a-z0-9_]*$/;

const hasTable = (deps: SchemaDeps, name: string): boolean =>
  deps.tx.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", name) !== undefined;

/** A search index no table feeds any more: the triggers of a type in use are on its table, and went with the table of a dropped one. */
const staleIndex = (deps: SchemaDeps, type: string): boolean =>
  hasTable(deps, `qx_${type}_fts`) &&
  !deps.tx.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'trigger' AND name = ?", `qx_${type}_fts_ad`);

/** Take the values of a type that is gone out of its index, its sync rows (kept, with no fields, so a device's cursor still lands) and its counts, and say whether anything was changed. Safe to run again, and
 * safe when a type of that name is made again, before or during the run: only copies of records that are not in the new table are emptied, and an index with its triggers belongs to the new type (they go with
 * the table they are on). The copies are gone through 200 at a time, with a turn after each, so the server is never held by their number. The hourly run leaves the counts of a type in use alone. */
export async function purgeDeadType(deps: SchemaDeps, type: string, turn: () => Promise<unknown>, hourly = false): Promise<boolean> {
  if (!NAME.test(type)) return false;
  const { tx } = deps;
  let changed = false;
  const write = (sql: string, ...p: string[]): void => {
    if ((tx.run(sql, ...p) as { changes?: number } | undefined)?.changes) changed = true;
  };
  if (hasTable(deps, "sync_rows"))
    for (let after = ""; ; ) {
      const ids = tx.all<{ id: string }>("SELECT id FROM sync_rows WHERE entity = ? AND id > ? ORDER BY id LIMIT 200", type, after);
      if (ids.length === 0) break;
      const last = ids[ids.length - 1]!.id;
      // asked for every slice, in the same turn as the write
      const spare = hasTable(deps, `rt_${type}`) ? `AND id NOT IN (SELECT id FROM rt_${type})` : "";
      write(`UPDATE sync_rows SET fields = '{}' WHERE entity = ? AND id > ? AND id <= ? AND fields <> '{}' ${spare}`, type, after, last);
      after = last;
      await turn();
    }
  if (hasTable(deps, "qx_counts") && !(hourly && hasTable(deps, `rt_${type}`))) write("DELETE FROM qx_counts WHERE type = ?", type);
  // a merge kept values to put its survivor back; a type made again keeps the merges of its own records
  if (hasTable(deps, "qm_merges")) {
    const spare = hasTable(deps, `rt_${type}`) ? `AND survivor NOT IN (SELECT id FROM rt_${type})` : "";
    write(`DELETE FROM qm_merges WHERE type = ? ${spare}`, type);
  }
  const fts = `qx_${type}_fts`;
  const stale = (): boolean => staleIndex(deps, type);
  if (!stale()) return changed;
  // emptied in slices first: one DROP of a big index would hold the loop. A row of it costs about a millisecond, far more on a busy machine, so a slice is sized by how long the last one took
  // the index is about to go: tidying its segments while it empties is wasted writing
  for (const [k, v] of [["automerge", 0], ["crisismerge", 1999]] as const) tx.run(`INSERT INTO "${fts}" ("${fts}", rank) VALUES ('${k}', ${v})`);
  for (let size = 10; stale(); ) {
    const t = ms();
    const r = tx.run(`DELETE FROM "${fts}" WHERE rowid IN (SELECT rowid FROM "${fts}" LIMIT ${size})`) as
      | { changes?: number }
      | undefined;
    if (!r?.changes) break;
    size = ms() - t > 10 ? Math.max(1, size >> 1) : Math.min(200, size * 2);
    await turn();
  }
  if (stale()) tx.exec(`DROP TABLE "${fts}"`);
  return true;
}

/** The names worth a look: a search index nothing feeds any more, and every name that was deleted once. A type that was never deleted has no old copies, so it is never gone through. One still waiting for its
 * restore window is left alone. */
export function deadTypes(deps: SchemaDeps): string[] {
  const { tx } = deps;
  if (!hasTable(deps, "sc_trash") || !hasTable(deps, "rs_types")) return [];
  const names = tx
    .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'qx\\_%\\_fts' ESCAPE '\\'")
    .map((t) => t.name.slice(3, -4))
    .filter((type) => staleIndex(deps, type));
  if (hasTable(deps, "sc_changes"))
    for (const r of tx.all<{ type: string }>(
      "SELECT DISTINCT json_extract(o.value, '$.type') AS type FROM sc_changes c, json_each(c.ops) o WHERE json_extract(o.value, '$.op') = 'type.drop'",
    ))
      names.push(r.type);
  return [...new Set(names)].filter((type) => NAME.test(type) && !tx.get("SELECT 1 AS x FROM sc_trash WHERE type = ? AND restored_at IS NULL", type));
}
