// What a move takes along and who gets it, as the Gate shows it and reads it again at Allow.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createMoveLook } from "../src/daemon/move-look.ts";
import type { MoveLookDeps } from "../src/daemon/move-look.ts";

const EVERY = ["usr_anna", "usr_ben", "usr_gwen"];
const OPENS: Record<string, string[]> = { fld_mine: ["usr_anna"], fil_a: ["usr_anna", "usr_ben"], fil_b: ["usr_anna"], fld_team: ["usr_anna", "usr_ben"], fld_all: EVERY, sit_page: ["usr_gwen"] };
const CHANGES: Record<string, string[]> = { fld_all: ["usr_ben"], fld_team: ["usr_ben"] };

function world(over: Partial<MoveLookDeps> = {}, pages: Record<string, { id: string; access: string }[]> = {}) {
  const sql = new DatabaseSync(":memory:");
  sql.exec(`CREATE TABLE files_folder (id TEXT, parent_id TEXT, name TEXT, updated_at INTEGER, deleted_at INTEGER);
    CREATE TABLE files_file (id TEXT, folder_id TEXT, name TEXT, version INTEGER, blob TEXT, updated_at INTEGER, deleted_at INTEGER);
    INSERT INTO files_folder VALUES ('fld_mine', NULL, 'Mine', 9, NULL), ('fld_sub', 'fld_mine', 'node_modules', 1, NULL);
    INSERT INTO files_file VALUES ('fil_a', 'fld_mine', 'a.md', 1, NULL, 2, NULL), ('fil_b', 'fld_sub', 'b.md', 1, NULL, 3, NULL), ('fil_gone', 'fld_mine', 'gone.md', 1, NULL, 4, 5);`);
  const look = createMoveLook({
    reach: { everyone: () => EVERY, members: () => EVERY, pagesOn: (id) => pages[id] ?? [], opens: (p, t) => OPENS[t.id]?.includes(p) === true, changes: (p, t) => CHANGES[t.id]?.includes(p) === true },
    db: () => ({ all: (q: string, ...a: unknown[]) => sql.prepare(q).all(...(a as never[])) }) as never,
    grouped: (people) => people.map((id) => ({ kind: "person", id })),
    named: () => [],
    others: () => [],
    topOf: () => "fld_team",
    ...over,
  });
  return { sql, look: (cap: string, input: unknown) => look("usr_anna", "agt_a", cap, input) };
}
const ids = (l: { id: string }[]): string[] => l.map((x) => x.id);

test("who can open it there, who can also change it, and who could only read it until now", async () => {
  const { look } = world();
  const move = await look("files.move", { fileId: "fil_a", toFolderId: "fld_all" });
  assert.deepEqual([ids(move!.opens), ids(move!.opensAndChanges), ids(move!.changes)], [["usr_gwen"], [], ["usr_ben"]]);
  const folder = await look("folders.move", { folderId: "fld_mine", parentId: "fld_team" });
  assert.deepEqual([ids(folder!.opens), ids(folder!.opensAndChanges), ids(folder!.changes)], [[], ["usr_ben"], []]);
  assert.deepEqual((await look("files.copy", { fileId: "fil_a", toFolderId: "fld_all" }))!.changes, [], "a copy leaves the one Ben reads as it is");
  assert.deepEqual(ids((await look("files.folder.move", { folderId: "fld_mine" }))!.opensAndChanges), ["usr_ben"], "no place named: the top of its tree");
  assert.deepEqual(ids((await look("folders.move", { folderId: "fld_mine", parentId: null }))!.opensAndChanges), [], "out of every folder");
  assert.equal(await look("files.rename", { fileId: "fil_a", name: "b" }), null, "no move");
});

test("everything in the folder and below it counts, whatever the folder is called; what is in the Trash does not", async () => {
  const { sql, look } = world({ others: () => [{ type: "note", id: "nte_1" }] });
  const go = async () => (await look("files.folder.move", { folderId: "fld_mine", toParentId: "fld_all" }))!.inside;
  const first = await go();
  assert.deepEqual(first.map((x) => [x.id, x.name]), [["fil_b", "b.md"], ["fil_a", "a.md"], ["fld_sub", null], ["nte_1", null]], "newest first; no name for what the asker can not open");
  const mark = async (): Promise<string> => JSON.stringify((await go()).map((x) => [x.id, x.mark]).sort());
  const was = await mark();
  for (const change of ["UPDATE files_file SET version = 2 WHERE id = 'fil_b'", "UPDATE files_file SET name = 'c.md' WHERE id = 'fil_b'", "UPDATE files_file SET folder_id = 'fld_mine' WHERE id = 'fil_b'", "UPDATE files_file SET deleted_at = NULL WHERE id = 'fil_gone'"]) {
    const before = await mark();
    sql.exec(change);
    assert.notEqual(await mark(), before, change);
  }
  assert.notEqual(await mark(), was);
});

test("a page on the place, and agents it is shared with by name", async () => {
  const pages = { fld_team: [{ id: "sit_page", access: "private" }] };
  const there = await world({}, pages).look("files.move", { fileId: "fil_a", toFolderId: "fld_team" });
  assert.deepEqual([ids(there!.pages), ids(there!.onPages)], [["sit_page"], ["usr_gwen"]]);
  const agent = (id: string, level: string) => ({ kind: "agent", id, level });
  const { look } = world({ named: (t) => (t.id === "fil_a" ? [agent("agt_b", "view"), agent("agt_c", "edit")] : [agent("agt_a", "edit"), agent("agt_b", "view"), agent("agt_b", "edit"), agent("agt_c", "view"), agent("agt_d", "view")]) });
  assert.deepEqual((await look("files.move", { fileId: "fil_a", toFolderId: "fld_team" }))!.named, [agent("agt_b", "edit"), agent("agt_d", "view")], "not the one that moves it, and not one that has as much now");
});
