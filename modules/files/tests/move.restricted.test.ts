// Moving a file or folder into a folder asks for the same right as making something there. The right on what is moved is not enough: without this, anyone could put their own file into another person's private folder.
// @reads /modules/files/migrations/0001_files_tree.sql
// @reads /generated/modules/files/schema.sql

import test from "node:test";
import assert from "node:assert/strict";
import { VyreErr } from "../../../packages/contracts/src/errors.ts";
import { handlers } from "../impl.ts";
import { open } from "../fixtures/lists-world.ts";

async function world() {
  const w = open();
  const personal = (await handlers["files.tree"](w.ctx, {})).roots.find((r) => r.key === "personal")!.folderId!;
  const folder = async (name: string) => (await handlers["files.folder.create"](w.ctx, { parentId: personal, name })).folder.folderId;
  const theirs = await folder("Theirs");
  const mine = await folder("Mine");
  const file = (await handlers["files.create"](w.ctx, { folderId: personal, name: "note.txt", content: { text: "x" } })).file.fileId;
  const real = w.ctx.authorize;
  const shut = () => {
    w.ctx.authorize = (a, r) => (r.id === theirs && a.level === "edit" ? { effect: "deny", reason: "no grant", decisionId: "dec_x" } : real(a, r));
  };
  return { w, theirs, mine, file, shut };
}

const code = async (run: () => Promise<unknown>): Promise<string> => {
  try {
    await run();
  } catch (e) {
    return e instanceof VyreErr ? e.error.code : String(e);
  }
  return "none";
};

test("a file cannot be moved into a folder you may not put things in", async () => {
  const { w, theirs, mine, file, shut } = await world();
  shut();
  assert.equal(await code(() => handlers["files.move"](w.ctx, { fileId: file, toFolderId: theirs })), "permission.no_grant");
  assert.equal(w.db.rows("files_file").filter((r) => r["folder_id"] === theirs).length, 0);
  assert.equal((await handlers["files.move"](w.ctx, { fileId: file, toFolderId: mine })).file.folderId, mine);
});

test("a folder cannot be moved into a folder you may not put things in", async () => {
  const { w, theirs, mine, shut } = await world();
  shut();
  assert.equal(await code(() => handlers["files.folder.move"](w.ctx, { folderId: mine, toParentId: theirs })), "permission.no_grant");
  assert.equal(w.db.rows("files_folder").filter((r) => r["parent_id"] === theirs).length, 0);
});
