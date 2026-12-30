// What the purge may and may not touch, on a real SQLite file: a type name that is in use again is left alone, a type dropped by the old code is found without its search index, and a record in the trash keeps no dropped value.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { deadTypes, purgeDeadType } from "../handlers/purge-type.ts";
import { cleanFields, purgeAllExpired } from "../handlers/purge.ts";
import type { SchemaDeps } from "../projections.ts";
import type { HoldAsker } from "../handlers/holds.ts";
import { putBack } from "../handlers/trash-restore.ts";

function world() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE sync_rows (entity TEXT, id TEXT, fields TEXT);
    CREATE TABLE rs_types (name TEXT PRIMARY KEY, def TEXT);
    CREATE TABLE rs_changes (cursor INTEGER PRIMARY KEY, type TEXT, before TEXT, after TEXT);
    CREATE TABLE sc_changes (ops TEXT);
    CREATE TABLE sc_trash (id INTEGER PRIMARY KEY, change_id TEXT, type TEXT, field TEXT, dropped_at INTEGER, expires_at INTEGER, rows INTEGER, payload TEXT, restored_at INTEGER)`);
  const tx = {
    get: (sql: string, ...p: never[]) => db.prepare(sql).get(...p),
    all: (sql: string, ...p: never[]) => db.prepare(sql).all(...p),
    run: (sql: string, ...p: never[]) => db.prepare(sql).run(...p),
    exec: (sql: string) => db.exec(sql),
  };
  const deps = { tx, now: () => 1 } as unknown as SchemaDeps;
  const synced = (entity: string, id: string): string | undefined =>
    (db.prepare("SELECT fields FROM sync_rows WHERE entity = ? AND id = ?").get(entity, id) as { fields: string } | undefined)?.fields;
  const has = (name: string): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(name) !== undefined;
  return { db, deps, synced, has };
}
const KEPT = '{"name":"kept"}';
const add = (db: DatabaseSync, id: string): void => void db.prepare("INSERT INTO sync_rows VALUES ('t', ?, ?)").run(id, KEPT);
const index = (db: DatabaseSync, triggers: boolean): void => {
  db.exec("CREATE VIRTUAL TABLE qx_t_fts USING fts5(body)");
  for (let i = 0; i < 50; i++) db.prepare("INSERT INTO qx_t_fts (body) VALUES (?)").run(`word${i}`);
  if (triggers) db.exec("CREATE TRIGGER qx_t_fts_ad AFTER DELETE ON rt_t BEGIN SELECT 1; END");
};

test("a type made again while the purge runs keeps its new rows and its new search index", async () => {
  const { db, deps, synced, has } = world();
  for (let i = 0; i < 500; i++) add(db, `old${i}`);
  index(db, false);
  let made = false;
  await purgeDeadType(deps, "t", async () => {
    if (made) return;
    made = true;
    db.exec("CREATE TABLE rt_t (id TEXT, data TEXT, deleted_at INTEGER); DROP TABLE qx_t_fts; INSERT INTO rt_t VALUES ('new', '{}', NULL)");
    add(db, "new");
    index(db, true);
  });
  assert.equal(synced("t", "new"), KEPT, "the new record's synced copy is as it was");
  assert.equal(synced("t", "old499"), "{}", "the old type's copies are still emptied");
  assert.ok(has("qx_t_fts"), "the new index is not dropped");
  assert.equal((db.prepare("SELECT count(*) AS n FROM qx_t_fts").get() as { n: number }).n, 50);
});

test("an index the old type left behind goes even when the name is in use again", async () => {
  const { db, deps, has } = world();
  db.exec("CREATE TABLE rt_t (id TEXT, data TEXT, deleted_at INTEGER)");
  index(db, false);
  await purgeDeadType(deps, "t", async () => {});
  assert.equal(has("qx_t_fts"), false);
});

test("the periodic run cleans a type dropped before the purge emptied synced copies, with no search index to find it by", async () => {
  const { db, deps, synced } = world();
  add(db, "old");
  db.prepare("INSERT INTO sc_changes VALUES (?)").run(JSON.stringify([{ op: "type.drop", type: "t" }]));
  await purgeAllExpired(deps, {} as HoldAsker);
  assert.equal(synced("t", "old"), "{}");
});

test("a type still in its restore window is not touched", async () => {
  const { db, deps, synced } = world();
  add(db, "old");
  db.prepare("INSERT INTO sc_changes VALUES (?)").run(JSON.stringify([{ op: "type.drop", type: "t" }]));
  db.exec("INSERT INTO sc_trash (type, field, payload, expires_at) VALUES ('t', NULL, '{}', 99)");
  await purgeAllExpired(deps, {} as HoldAsker);
  assert.equal(synced("t", "old"), KEPT);
});

test("a dropped field leaves every row of the type, the ones in the trash too", async () => {
  const { db, deps } = world();
  db.exec("CREATE TABLE rt_t (id TEXT, data TEXT, deleted_at INTEGER)");
  for (let i = 0; i < 700; i++) db.prepare("INSERT INTO rt_t VALUES (?, ?, ?)").run(`r${i}`, JSON.stringify({ name: `n${i}`, note: "secret" }), i % 2 ? 5 : null);
  // the copies kept for synced devices: of a record in the trash, and of one whose row is gone
  for (const id of ["r1", "gone"]) db.prepare("INSERT INTO sync_rows VALUES ('t', ?, ?)").run(id, '{"name":"n","note":"secret"}');
  await cleanFields(deps, "t", ["note"]);
  const copies = db.prepare("SELECT fields FROM sync_rows").all() as { fields: string }[];
  assert.deepEqual(copies.map((r) => r.fields), ['{"name":"n"}', '{"name":"n"}']);
  const rows = db.prepare("SELECT data FROM rt_t").all() as { data: string }[];
  assert.equal(rows.filter((r) => r.data.includes("secret")).length, 0);
  assert.equal(rows.filter((r) => r.data.includes('"name"')).length, 700, "every other value stays");
});

test("a value typed into a saved view's filter goes with its field, and the rest of the view stays", async () => {
  const { db, deps } = world();
  db.exec("CREATE TABLE sc_views (view_id TEXT, type TEXT, spec TEXT, updated_at INTEGER); CREATE TABLE qx_counts (type TEXT, key TEXT)");
  const spec = { filter: { and: [{ field: "note", op: "eq", value: "secret" }, { field: "name", op: "eq", value: "stays" }] }, colorRules: [{ when: { field: "note", op: "contains", value: "secret" } }], sort: [{ field: "name" }] };
  db.prepare("INSERT INTO sc_views VALUES ('v', 't', ?, 0)").run(JSON.stringify(spec));
  db.exec(`INSERT INTO qx_counts VALUES ('t', '{"value":"secret"}')`);
  await cleanFields(deps, "t", ["note"]);
  const got = (db.prepare("SELECT spec FROM sc_views").get() as { spec: string }).spec;
  assert.ok(!got.includes("secret"), got);
  assert.ok(got.includes('"stays"'), "a condition on another field keeps its value");
  assert.equal((db.prepare("SELECT count(*) AS n FROM qx_counts").get() as { n: number }).n, 0);
});

test("the periodic run has nothing to do once the leftovers are gone, and leaves a type in use alone", async () => {
  const { db, deps, synced } = world();
  db.exec("CREATE TABLE qx_counts (type TEXT, key TEXT); CREATE TABLE rt_live (id TEXT, data TEXT, deleted_at INTEGER)");
  db.exec("CREATE VIRTUAL TABLE qx_live_fts USING fts5(body); CREATE TRIGGER qx_live_fts_ad AFTER DELETE ON rt_live BEGIN SELECT 1; END");
  db.exec("INSERT INTO qx_counts VALUES (\x27live\x27, \x27{}\x27)");
  add(db, "old");
  db.prepare("INSERT INTO sc_changes VALUES (?)").run(JSON.stringify([{ op: "type.drop", type: "t" }]));
  assert.deepEqual(deadTypes(deps), ["t"]);
  await purgeAllExpired(deps, {} as HoldAsker);
  assert.equal(synced("t", "old"), "{}");
  assert.equal(await purgeDeadType(deps, "t", async () => {}, true), false, "the next run changes nothing");
  assert.equal((db.prepare("SELECT count(*) AS n FROM qx_counts").get() as { n: number }).n, 1, "the counts of a type in use stay");
});

test("an older drop waits while a newer type of the same name can still be restored", async () => {
  const { db, deps, synced } = world();
  add(db, "new");
  const def = JSON.stringify({ def: { fields: [{ key: "name" }] } });
  db.prepare("INSERT INTO sc_trash (type, field, payload, expires_at) VALUES (\x27t\x27, NULL, ?, 0)").run(def);
  db.prepare("INSERT INTO sc_trash (type, field, payload, expires_at) VALUES (\x27t\x27, \x27name\x27, \x27{}\x27, 0)").run();
  db.prepare("INSERT INTO sc_trash (type, field, payload, expires_at) VALUES (\x27t\x27, NULL, ?, 99)").run(def);
  await purgeAllExpired(deps, {} as HoldAsker);
  assert.equal(synced("t", "new"), KEPT, "the newer type keeps its copies");
  assert.equal((db.prepare("SELECT count(*) AS n FROM sc_trash").get() as { n: number }).n, 3, "nothing is given up yet");
});

test("a view whose value was emptied stays refused when the field comes back, a part of a field too", async () => {
  const { db, deps } = world();
  db.exec("CREATE TABLE sc_views (view_id TEXT, type TEXT, spec TEXT, updated_at INTEGER)");
  const spec = { filter: { or: [{ field: "note", op: "contains", value: "secret" }, { not: { field: "note.city", op: "eq", value: "secret-city" } }, { field: "note", op: "empty" }] } };
  db.prepare("INSERT INTO sc_views VALUES (\x27v\x27, \x27t\x27, ?, 0)").run(JSON.stringify(spec));
  await cleanFields(deps, "t", ["note"]);
  const got = (db.prepare("SELECT spec FROM sc_views").get() as { spec: string }).spec;
  assert.ok(!got.includes("secret"), got);
  const [a, b, c] = (JSON.parse(got) as { filter: { or: [{ field: string }, { not: { field: string } }, { field: string }] } }).filter.or;
  assert.equal(a.field, "note (deleted)", "a name no field can have, so the view is refused until someone sets the condition again");
  assert.equal(b.not.field, "note (deleted)");
  assert.equal(c.field, "note", "a condition with no value is as it was");
});

test("a field that comes back while the run goes keeps the values not yet reached, in rows and synced copies", async () => {
  for (const [back, rowsKept, copiesKept] of [[2, 400, 700], [5, 0, 400]] as const) {
    const { db, deps } = world();
    db.exec("CREATE TABLE rt_t (id TEXT, data TEXT, deleted_at INTEGER)");
    for (let i = 0; i < 700; i++) {
      const id = `r${String(i).padStart(3, "0")}`;
      db.prepare("INSERT INTO rt_t VALUES (?, \x27{\"note\":\"v\"}\x27, NULL)").run(id);
      db.prepare("INSERT INTO sync_rows VALUES (\x27t\x27, ?, \x27{\"note\":\"v\"}\x27)").run(id);
    }
    let calls = 0;
    await cleanFields(deps, "t", ["note"], async () => new Set(++calls > back ? [] : ["note"]));
    const left = (sql: string): number => (db.prepare(sql).get() as { n: number }).n;
    assert.equal(left("SELECT count(*) AS n FROM rt_t WHERE data LIKE \x27%note%\x27"), rowsKept);
    assert.equal(left("SELECT count(*) AS n FROM sync_rows WHERE fields LIKE \x27%note%\x27"), copiesKept);
  }
});

test("a run with nothing to do writes nothing to the Space file", async () => {
  const { db, deps } = world();
  db.exec("CREATE TABLE rt_live (id TEXT, data TEXT, deleted_at INTEGER)");
  db.exec("CREATE VIRTUAL TABLE qx_live_fts USING fts5(body); CREATE TRIGGER qx_live_fts_ad AFTER DELETE ON rt_live BEGIN SELECT 1; END");
  const untouchable = new Proxy({}, { get: () => assert.fail("the Space file was touched") });
  await purgeAllExpired({ ...deps, host: { store: { db: untouchable } } } as unknown as SchemaDeps, {} as HoldAsker);
});

test("a type cleaned by the old version whose name is in use again still loses the old synced copies, and keeps the new ones", async () => {
  const { db, deps, synced } = world();
  db.exec("CREATE TABLE rt_t (id TEXT, data TEXT, deleted_at INTEGER); INSERT INTO rt_t VALUES ('new', '{}', NULL)");
  add(db, "old");
  add(db, "new");
  db.prepare("INSERT INTO sc_changes VALUES (?)").run(JSON.stringify([{ op: "type.drop", type: "t" }]));
  await purgeAllExpired(deps, {} as HoldAsker);
  assert.equal(synced("t", "old"), "{}");
  assert.equal(synced("t", "new"), KEPT);
  assert.equal(await purgeDeadType(deps, "t", async () => {}, true), false, "the next run changes nothing");
});

test("a type that was never deleted is not looked through", async () => {
  const { db, deps, synced } = world();
  db.exec("CREATE TABLE rt_t (id TEXT, data TEXT, deleted_at INTEGER); CREATE VIRTUAL TABLE qx_t_fts USING fts5(body); CREATE TRIGGER qx_t_fts_ad AFTER DELETE ON rt_t BEGIN SELECT 1; END");
  add(db, "not-in-the-table");
  await purgeAllExpired(deps, {} as HoldAsker);
  assert.deepEqual(deadTypes(deps), []);
  assert.equal(synced("t", "not-in-the-table"), KEPT);
});

test("a big type whose name was used before is gone through in small parts, with a pause after each", async () => {
  const { db, deps, synced } = world();
  db.exec("CREATE TABLE rt_t (id TEXT PRIMARY KEY, data TEXT, deleted_at INTEGER)");
  for (let i = 1000; i < 2000; i++) {
    add(db, `r${i}`);
    db.prepare("INSERT INTO rt_t VALUES (?, '{}', NULL)").run(`r${i}`);
  }
  add(db, "zold");
  let pauses = 0;
  const changed = await purgeDeadType(deps, "t", async () => void pauses++, true);
  assert.ok(pauses >= 5, `paused ${pauses} times over 1001 copies`);
  assert.equal(changed, true);
  assert.equal(synced("t", "zold"), "{}");
  assert.equal(synced("t", "r1500"), KEPT);
  assert.equal(await purgeDeadType(deps, "t", async () => {}, true), false, "nothing left to change");
});

test("a value the store will not take is answered back, so it stays in Trash", async () => {
  const { db, deps } = world();
  db.exec("CREATE TABLE rt_t (id TEXT, data TEXT, deleted_at INTEGER); INSERT INTO rt_t VALUES ('a', '{}', NULL), ('b', '{}', NULL), ('c', '{}', NULL)");
  const store = {
    get: async (_t: string, id: string) => (id === "c" ? null : { version: 1 }),
    update: async (_t: string, id: string) => {
      if (id === "a") throw new Error("not one of the options");
    },
  };
  const left = await putBack({ ...deps, store } as unknown as SchemaDeps, "t", "note", { a: "old", b: "fine", c: "moved", gone: "deleted for good" }, false);
  assert.deepEqual(left, { a: "old", c: "moved" });
});

test("a deleted type takes the values kept for undoing a merge with it, and a type made again keeps its own", async () => {
  const { db, deps } = world();
  db.exec("CREATE TABLE qm_merges (type TEXT, survivor TEXT); INSERT INTO qm_merges VALUES ('t', 'old'), ('t', 'new'), ('other', 'x')");
  const left = () => db.prepare("SELECT type || ':' || survivor AS m FROM qm_merges ORDER BY m").all().map((r) => r.m);
  db.exec("CREATE TABLE rt_t (id TEXT); INSERT INTO rt_t VALUES ('new')");
  await purgeDeadType(deps, "t", async () => {});
  assert.deepEqual(left(), ["other:x", "t:new"], "made again: only the old merges go");
  db.exec("DROP TABLE rt_t");
  await purgeDeadType(deps, "t", async () => {});
  assert.deepEqual(left(), ["other:x"], "gone for good: all of them go");
});
