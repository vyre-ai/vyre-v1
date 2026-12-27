// What goes along with a call besides its own words, and what is in it (gateway/handed-on.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { handsOn, insideOf, textsOf } from "../src/gateway/handed-on.ts";

/** Work holds a.txt, and Deep in it holds b.txt. */
function world(others: string[] = []) {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE files_folder (id TEXT, parent_id TEXT, name TEXT);
    CREATE TABLE files_file (id TEXT, folder_id TEXT, name TEXT, blob TEXT);
    CREATE TABLE files_file_version (id TEXT, file_id TEXT, blob TEXT, name TEXT, reason TEXT);
    CREATE TABLE files_blob (id TEXT, size INTEGER);
    CREATE TABLE files_comment (file_id TEXT, text TEXT, anchor TEXT, deleted_at INTEGER);
    CREATE TABLE files_markup (file_id TEXT, strokes TEXT);
    CREATE TABLE files_mark (target_id TEXT, text TEXT, label TEXT, removed_at INTEGER);
    CREATE TABLE files_changeset (id TEXT, folder_id TEXT, state TEXT);
    INSERT INTO files_folder VALUES ('fld_work', NULL, 'Work'), ('fld_deep', 'fld_work', 'Deep');
    INSERT INTO files_file VALUES ('fil_a', 'fld_work', 'a.txt', NULL), ('fil_b', 'fld_deep', 'b.txt', NULL)`);
  const inside = insideOf({ all: (sql, ...args) => db.prepare(sql).all(...(args as string[])) }, () => others);
  const files: Record<string, unknown> = { fil_a: { text: "one", truncated: false }, fil_b: { text: "two", truncated: false } };
  const look = (id: string, fresh = false) => textsOf({ files: [id], unread: false, fresh }, inside, async (f, version) => files[version ?? f]);
  return { db, files, look };
}

test("a folder is looked into at any depth, with the names in it", async () => {
  const { look } = world();
  const got = await look("fld_work");
  assert.equal(got.unread, false);
  assert.deepEqual(got.texts.toSorted(), ["Deep", "Work", "a.txt", "b.txt", "one", "two"]);
  assert.deepEqual((await look("fil_a")).texts.toSorted(), ["a.txt", "one"], "a file alone brings its name");
});

test("what can not be looked into whole counts as holding every fact", async () => {
  const all = { texts: [], unread: true };
  assert.deepEqual(await world().look("fld_gone"), all, "a folder that is not there");
  assert.deepEqual(await world(["a chat"]).look("fld_work"), all, "a chat placed in the folder");
  for (const bad of [undefined, { text: "", truncated: false }, { text: "half", truncated: true }, { text: "\ufffd\u0000", truncated: false }]) {
    const w = world();
    w.files["fil_b"] = bad;
    assert.deepEqual(await w.look("fld_work"), all, `a file deep in it reads as ${JSON.stringify(bad)}`);
  }
  const many = world();
  for (let i = 0; i < 20; i++) many.db.exec(`INSERT INTO files_file VALUES ('fil_x${i}', 'fld_deep', 'x', NULL)`);
  assert.deepEqual(await many.look("fld_work"), all, "more files than are looked into");
});

test("the thing that moves is looked into, never the place it goes to", () => {
  const on = (cap: string, input: unknown) => handsOn(cap, input, true);
  assert.deepEqual(on("files.folder.move", { folderId: "fld_a", toParentId: "fld_b" }), { files: ["fld_a"], unread: false });
  assert.deepEqual(on("folders.move", { folderId: "fld_a", parentId: "fld_b" }), { files: ["fld_a"], unread: false });
  assert.deepEqual(on("folders.place", { resource: { type: "file", id: "fil_a" }, folderId: "fld_b" }), { files: ["fil_a"], unread: false });
  assert.deepEqual(on("folders.place", { resource: { type: "chat", id: "thr_a" }, folderId: "fld_b" }), { files: [], unread: true });
  assert.deepEqual(on("folders.place", { folderId: "fld_b" }), { files: [], unread: true });
  assert.deepEqual(on("sites.artifact_publish", { title: "Plan", folderId: "fld_a" }), { files: ["fld_a"], unread: false });
  assert.deepEqual(on("sites.artifact_publish", { title: "Plan", path: "/tmp/plan" }), { files: [], unread: true });
});

test("older versions and what is written on a file go along with it, and stay behind when a new file is made of it", async () => {
  const w = world();
  w.db.exec(`UPDATE files_file SET blob = 'now' WHERE id = 'fil_b';
    INSERT INTO files_blob VALUES ('now', 3), ('was', 3), ('none', 0);
    INSERT INTO files_file_version VALUES ('ver_1', 'fil_b', 'none', NULL, NULL), ('ver_2', 'fil_b', 'was', 'For the boss', NULL), ('ver_3', 'fil_b', 'was', NULL, 'restore'), ('ver_4', 'fil_b', 'now', NULL, NULL);
    INSERT INTO files_comment VALUES ('fil_b', 'a comment', '{}', NULL), ('fil_b', 'taken back', '{}', 5);
    INSERT INTO files_markup VALUES ('fil_b', 'drawn');
    INSERT INTO files_mark VALUES ('fil_b', 'covered', 'a label', NULL)`);
  assert.deepEqual(await w.look("fil_b"), { texts: [], unread: true }, "an older version that can not be read");
  w.files["ver_3"] = { text: "before", truncated: false };
  const now = ["a label", "b.txt", "covered", "two"];
  assert.deepEqual((await w.look("fil_b")).texts.toSorted(), [...now, "For the boss", "a comment", "before", "drawn", "restore", "{}"].toSorted());
  assert.ok((await w.look("fld_work")).texts.includes("a comment"), "also deep in a folder");
  assert.deepEqual((await w.look("fil_b", true)).texts.toSorted(), now);
  w.db.exec("INSERT INTO files_changeset VALUES ('chg_1', 'fld_deep', 'open')");
  assert.deepEqual(await w.look("fld_work"), { texts: [], unread: true }, "a change kept with the folder");
});

test("only a copy leaves the past of a file behind", () => {
  assert.equal(handsOn("files.copy", { fileId: "fil_a", toFolderId: "fld_b" }, true)?.fresh, true);
  assert.equal(handsOn("files.move", { fileId: "fil_a", toFolderId: "fld_b" }, true)?.fresh, undefined);
});

test("more than 20 files together are not looked into, also when no folder alone holds that many", async () => {
  const { db } = world();
  const inside = insideOf({ all: (sql, ...args) => db.prepare(sql).all(...(args as string[])) }, () => []);
  for (const f of ["fld_one", "fld_two"]) {
    db.exec(`INSERT INTO files_folder VALUES ('${f}', NULL, 'F')`);
    for (let i = 0; i < 11; i++) db.exec(`INSERT INTO files_file VALUES ('fil_${f.slice(4)}${i}', '${f}', 'n', NULL)`);
  }
  const look = async (...files: string[]) => (await textsOf({ files, unread: false }, inside, async () => ({ text: "tea", truncated: false }))).unread;
  assert.deepEqual([await look("fld_one"), await look("fld_two"), await look("fld_one", "fld_two")], [false, false, true]);
});
