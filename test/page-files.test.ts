// What a page or a folder holds: opening one up shows everything below it, so a stranger\x27s words anywhere in it count.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { alsoShown, holding, pagesShowing, showsOutside, withInside, writtenBehind } from "../lib/page-files.ts";

function space(): { all(sql: string, ...a: unknown[]): unknown[]; run(sql: string, ...a: unknown[]): void } {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE sites_site (id TEXT, target_folder TEXT, owner TEXT DEFAULT 'usr_ann', access TEXT DEFAULT 'private', deleted_at INTEGER);
    CREATE TABLE access_grants ("resourceType" TEXT, "resourceId" TEXT, deleted_at INTEGER);
    CREATE TABLE files_folder (id TEXT, parent_id TEXT);
    CREATE TABLE files_file (id TEXT, folder_id TEXT, updated_at INTEGER, blob TEXT);
    CREATE TABLE files_file_version (file_id TEXT, blob TEXT);
    CREATE TABLE gate_text_source (id TEXT, source TEXT, thread_id TEXT, at INTEGER);
    CREATE TABLE gate_text_open (id TEXT, source TEXT, thread_id TEXT, ids TEXT, at INTEGER, "until" INTEGER);
    CREATE TABLE gate_taint (thread_id TEXT, source TEXT);
    INSERT INTO files_folder VALUES (\x27fld_top\x27, NULL), (\x27fld_mid\x27, \x27fld_top\x27), (\x27fld_low\x27, \x27fld_mid\x27), (\x27fld_other\x27, NULL), (\x27fld_ring\x27, \x27fld_ring\x27);
    INSERT INTO files_file VALUES (\x27fil_theirs\x27, \x27fld_low\x27, 50, \x27blb_theirs\x27), (\x27fil_old\x27, \x27fld_low\x27, 10, \x27blb_old\x27), (\x27fil_ours\x27, \x27fld_other\x27, 50, \x27blb_ours\x27);
    INSERT INTO files_file_version VALUES (\x27fil_theirs\x27, \x27blb_before\x27), (\x27fil_ours\x27, \x27blb_ours\x27);
    INSERT INTO sites_site (id, target_folder) VALUES (\x27sit_low\x27, \x27fld_low\x27), (\x27sit_top\x27, \x27fld_top\x27), (\x27sit_other\x27, \x27fld_other\x27), (\x27sit_port\x27, NULL);
    INSERT INTO gate_text_source VALUES (\x27fil_theirs\x27, \x27inbox.list\x27, \x27thr_a\x27, 50);`);
  return { all: (sql, ...a) => db.prepare(sql).all(...(a as string[])), run: (sql, ...a) => void db.prepare(sql).run(...(a as string[])) };
}

test("a file, its folder, every folder above it and every page on one of those show it; a folder beside it does not", () => {
  const db = space();
  for (const id of ["fil_theirs", "fld_low", "fld_mid", "fld_top", "sit_low", "sit_top"]) assert.equal(showsOutside(db, [id]), true, id);
  for (const id of ["fil_ours", "fil_old", "fld_other", "sit_other", "sit_port", "fld_ring", "usr_ann"]) assert.equal(showsOutside(db, [id]), false, id);
  assert.equal(showsOutside(db, []), false);
});
test("stored content shows what the file that holds it shows, also when only an older version does", () => {
  const db = space();
  for (const id of ["blb_theirs", "blb_before"]) assert.equal(showsOutside(db, [id]), true, id);
  for (const id of ["blb_ours", "blb_old", "blb_nowhere"]) assert.equal(showsOutside(db, [id]), false, id);
  db.run("DROP TABLE files_file_version");
  assert.deepEqual(holding(db, ["blb_ours"]), ["fil_ours"]);
  db.run("DROP TABLE files_file");
  assert.deepEqual(holding(db, ["blb_ours"]), []);
});
test("a mark that cannot be read counts as marked", () => {
  const db = space();
  db.run("DROP TABLE gate_text_source");
  assert.equal(showsOutside(db, ["fil_ours"]), true);
});
test("a Space without Files or Sites has nothing to look into", () => {
  const db = space();
  for (const t of ["sites_site", "files_folder", "files_file"]) db.run(`DROP TABLE ${t}`);
  assert.deepEqual(withInside(db, ["sit_low", "fld_low"]), ["sit_low", "fld_low"]);
  assert.deepEqual(writtenBehind(db, ["sit_low"], 0), []);
});
test("only what was written since then is a page\x27s new words, and a folder that was there keeps its own name", () => {
  assert.deepEqual(writtenBehind(space(), ["sit_low"], 40), ["fil_theirs"]);
  assert.deepEqual(writtenBehind(space(), ["sit_low"], 60), []);
});
test("words written into a folder are shown by every page on it or on a folder above it, and by a file shared on its own", () => {
  const db = space();
  const ids = (folder: string): string[] => alsoShown(db, folder).pages.map((p) => p.id).sort();
  assert.deepEqual(ids("fld_low"), ["sit_low", "sit_top"]);
  assert.deepEqual(ids("fld_top"), ["sit_top"], "a page below shows nothing of the folder above it");
  assert.deepEqual(ids("fld_ring"), []);
  db.run("UPDATE sites_site SET deleted_at = 5 WHERE id = 'sit_top'");
  assert.deepEqual(ids("fld_low"), ["sit_low"], "a page that is gone shows nothing");
  assert.deepEqual(alsoShown(db, "fld_low").files, []);
  db.run("INSERT INTO access_grants VALUES ('file', 'fil_old', NULL), ('file', 'fil_theirs', 5), ('file', 'fil_ours', NULL)");
  assert.deepEqual(alsoShown(db, "fld_low").files, ["fil_old"]);
  db.run("DROP TABLE sites_site");
  assert.throws(() => alsoShown(db, "fld_low"), "what cannot be read is an error, never nobody");
});

test("the pages that show a folder or a file are found from its folder and every folder above it", () => {
  const db = space();
  const ids = (id: string): string[] => pagesShowing(db, id).map((p) => p.id).sort();
  assert.deepEqual(ids("fld_low"), ["sit_low", "sit_top"]);
  assert.deepEqual(ids("fld_mid"), ["sit_top"], "a page on the folder above");
  assert.deepEqual(ids("fil_theirs"), ["sit_low", "sit_top"]);
  assert.deepEqual(ids("fil_gone"), []);
  db.run("DROP TABLE sites_site");
  assert.deepEqual(ids("fld_low"), [], "a Space without pages");
});
