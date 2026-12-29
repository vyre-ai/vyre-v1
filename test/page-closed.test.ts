// Which pages count as closed to everybody but the person asking. Each line of the rule is tried alone: on a real server a second rule covers some of them.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { closedBut } from "../lib/page-files.ts";

function world(page: { owner?: string; access?: string } = {}, more: string[] = []) {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE sites_site (id TEXT, owner TEXT, access TEXT, target_folder TEXT, deleted_at INTEGER);
    CREATE TABLE files_folder (id TEXT, parent_id TEXT);
    CREATE TABLE files_file (id TEXT, folder_id TEXT);
    CREATE TABLE files_external_link (file_id TEXT, revoked_at INTEGER);
    INSERT INTO files_folder VALUES ('fld_top', NULL), ('fld_a', 'fld_top'), ('fld_under', 'fld_a');
    INSERT INTO files_file VALUES ('fil_deep', 'fld_under')`);
  db.prepare("INSERT INTO sites_site VALUES (?, ?, ?, ?, NULL)").run("sit_a", page.owner ?? "usr_me", page.access ?? "private", "fld_a");
  for (const sql of more) db.exec(sql);
  return { all: (sql: string, ...a: unknown[]) => db.prepare(sql).all(...(a as string[])) };
}
const nobody = () => true;

test("my own private page and its folder are closed", () => {
  assert.equal(closedBut(world(), "sit_a", "usr_me", nobody), true);
  assert.equal(closedBut(world(), "fld_a", "usr_me", nobody), true);
  assert.equal(closedBut(world({ owner: "agt_mine" }), "sit_a", "usr_me", nobody), true);
});

test("a page that is not private, or is another person, is not closed, nor is its folder", () => {
  for (const page of [{ access: "space" }, { access: "public" }, { access: "password" }, { owner: "usr_other" }])
    for (const id of ["sit_a", "fld_a"]) assert.equal(closedBut(world(page), id, "usr_me", nobody), false, `${JSON.stringify(page)} ${id}`);
});

test("somebody else who can open it: not closed", () => {
  assert.equal(closedBut(world(), "sit_a", "usr_me", () => false), false);
  assert.equal(closedBut(world(), "fld_a", "usr_me", (type) => type === "site"), false);
});

test("a folder that also feeds a page others can open, from itself or from above, is not closed", () => {
  for (const at of ["fld_a", "fld_top"])
    assert.equal(closedBut(world({}, [`INSERT INTO sites_site VALUES ('sit_b', 'usr_me', 'public', '${at}', NULL)`]), "fld_a", "usr_me", nobody), false, at);
});

test("a link on a file below the folder, a file on its own, and a page not found: not closed", () => {
  assert.equal(closedBut(world({}, [`INSERT INTO files_external_link VALUES ('fil_deep', NULL)`]), "fld_a", "usr_me", nobody), false);
  assert.equal(closedBut(world({}, [`INSERT INTO files_external_link VALUES ('fil_deep', 5)`]), "fld_a", "usr_me", nobody), true);
  assert.equal(closedBut(world(), "fil_deep", "usr_me", nobody), false);
  assert.equal(closedBut(world(), "sit_gone", "usr_me", nobody), false);
});
