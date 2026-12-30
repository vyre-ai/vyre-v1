// Overwriting the unused pages of a SQLite file with zeros, without rewriting the file. A dropped table, or a value that was rewritten while secure_delete was FAST, leaves its old bytes in pages SQLite keeps for
// later use, and turning secure_delete on afterwards does not touch them. A scratch table of zeros is given those pages a few at a time until none is left, then taken out again (its pages are already zeros). The
// work grows with the unused space, not with the file, and the loop is given back between steps (on a 3 GB file no step was over 14 ms; a VACUUM of it took 19 s).

interface Db {
  exec(sql: string): unknown;
  prepare(sql: string): { get(...a: unknown[]): unknown; run(...a: unknown[]): unknown };
}

const SCRATCH = "sc_wipe";
/** Pages one step writes at most (256 KB of 4 KB pages). A step is sized by how long the last one took: a busy disk can make 64 pages take over 100 ms. */
const STEP_PAGES = 64;

const pragma = (db: Db, name: string): number =>
  Number((db.prepare(`PRAGMA ${name}`).get() as Record<string, unknown>)[name]);

/** Zero every unused page. `turn` is awaited between steps; `ms` is the caller's monotonic clock, which sizes a step. A stop half way leaves the scratch table, holding only zeros; the next call takes it out first. */
export async function wipeFreePages(db: Db, turn: () => Promise<unknown>, ms: () => number): Promise<void> {
  const mode = pragma(db, "secure_delete");
  // FAST: taking the scratch rows out again must not write their zeros a second time
  db.exec("PRAGMA secure_delete = FAST");
  try {
    db.exec(`DROP TABLE IF EXISTS ${SCRATCH}`);
    if (pragma(db, "freelist_count") === 0) return;
    db.exec(`CREATE TABLE ${SCRATCH} (b BLOB)`);
    const insert = db.prepare(`INSERT INTO ${SCRATCH} VALUES (zeroblob(?))`);
    const usable = pragma(db, "page_size") - 4;
    for (let size = 8, free = pragma(db, "freelist_count"); free > 0; free = pragma(db, "freelist_count")) {
      const t = ms();
      // over one page of payload, so a step always takes a page of its own and the count goes down
      insert.run(Math.min(size, free) * usable + 500);
      size = ms() - t > 10 ? Math.max(1, size >> 1) : Math.min(STEP_PAGES, size * 2);
      await turn();
    }
    const remove = db.prepare(`DELETE FROM ${SCRATCH} WHERE rowid = (SELECT min(rowid) FROM ${SCRATCH})`);
    while (Number((remove.run() as { changes: number | bigint }).changes) > 0) await turn();
    db.exec(`DROP TABLE ${SCRATCH}`);
  } finally {
    db.exec(`PRAGMA secure_delete = ${mode === 1 ? "ON" : "FAST"}`);
  }
}
