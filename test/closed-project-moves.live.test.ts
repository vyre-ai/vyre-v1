// A closed project stays closed when somebody moves its folder or what is in it, on a real server and after a restart; a refused move changes nothing.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { seededDir } from "./memory-live-kit.ts";
import { hold } from "./support/message-kill-server.ts";
import { as, join } from "./support/people.ts";
import type { Caller, Out } from "./support/people.ts";

const until = async (what: string, ok: () => boolean | Promise<boolean>): Promise<void> => {
  for (let i = 0; i < 160; i++) {
    if (await ok()) return;
    await new Promise((r) => setTimeout(r, 125));
  }
  assert.fail(`never: ${what}`);
};
const good = (r: Out, what: string): Out["data"] => {
  assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.data).slice(0, 300)}`);
  return r.data;
};
const refused = (r: Out, words: RegExp, what: string): void => {
  assert.notEqual(r.status, 200, `${what} was let through`);
  assert.match(String(r.data?.error?.message ?? ""), words, what);
};

test("moving never opens a closed project", { timeout: 170_000 }, async (t) => {
  const dir = seededDir();
  let up = await hold(dir);
  t.after(() => {
    up.child.kill("SIGKILL");
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const rows = (sql: string, ...a: string[]): Record<string, unknown>[] => {
    const db = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
    try {
      db.exec("PRAGMA busy_timeout = 5000");
      return db.prepare(sql).all(...a);
    } finally {
      db.close();
    }
  };
  const owner = (): Caller => as(up.d, up.d.token);
  const noah = await join(up.d, owner(), "Member", "noah", "Noah");
  const max = await join(up.d, owner(), "Member", "max", "Max");
  const N = (): Caller => as(up.d, noah.token);
  const project = async (title: string): Promise<{ recordId: string; folderId: string }> => {
    const id = good(await N()("projects.create", { type: "project", title }), title).projectId as string;
    await until(`${title} has a folder`, () => Boolean(rows("SELECT folderId FROM projects_project WHERE projectId = ?", id)[0]?.folderId));
    const row = rows("SELECT recordId, folderId FROM projects_project WHERE projectId = ?", id)[0];
    return { recordId: String(row?.recordId), folderId: String(row?.folderId) };
  };
  const closed = await project("Zebra");
  const open = await project("Openone");
  const late = await project("Laterclosed");
  good(await N()("access.audience_set", { resource: { type: "record", id: closed.recordId }, audience: "added" }), "close it");
  const sub = good(await N()("files.folder.create", { parentId: closed.folderId, name: "deep" }), "sub").folder.folderId as string;
  const write = async (folderId: string, name: string): Promise<string> =>
    good(await N()("files.create", { folderId, name, content: { text: "the wages" } }), name).file.fileId as string;
  const secret = await write(closed.folderId, "secret.md");
  const trashed = await write(closed.folderId, "trashed.md");
  const plain = await write(open.folderId, "plain.md");
  const shut = async (when: string): Promise<void> => {
    for (const [who, token] of [["the owner", up.d.token], ["another member", max.token]] as const)
      for (const [cap, input] of [["files.folder.get", { folderId: closed.folderId }], ["files.folder.get", { folderId: sub }], ["files.read", { fileId: secret }]] as const)
        assert.notEqual((await as(up.d, token)(cap, input)).status, 200, `${who} opens it with ${cap} ${when}`);
  };
  const shelf = good(await owner()("folders.create", { type: "file", name: "Shelf", scope: "space" }), "a shared shelf").folder.id as string;
  good(await owner()("access.share", { resource: { type: "folder", id: shelf }, subject: { kind: "person", id: noah.id }, level: "edit" }), "Noah may add to it");
  // a file put on the shelf while the project was open, which was then closed: it still belongs to the project
  const shelved = await write(late.folderId, "shelved.md");
  good(await N()("folders.place", { resource: { type: "file", id: shelved }, folderId: shelf }), "on the shelf");
  good(await N()("access.audience_set", { resource: { type: "record", id: late.recordId }, audience: "added" }), "close the late one");
  await until("closed to others", async () => (await as(up.d, max.token)("files.read", { fileId: secret })).status !== 200);
  const place = (): unknown => [
    rows("SELECT id, parent_id, path FROM files_folder WHERE id IN (?, ?) ORDER BY id", closed.folderId, sub),
    rows("SELECT id, folder_id FROM files_file WHERE id = ?", secret),
  ];
  const before = place();

  const tries = async (): Promise<void> => {
    refused(await N()("files.folder.move", { folderId: closed.folderId }), /stays where it is/, "the folder to the top");
    refused(await N()("files.folder.move", { folderId: closed.folderId, toParentId: open.folderId }), /stays where it is/, "the folder into an open project");
    refused(await N()("files.folder.move", { folderId: sub, toParentId: open.folderId }), /stays in that folder/, "a folder in it");
    refused(await N()("files.move", { fileId: secret, toFolderId: open.folderId }), /stays in that folder/, "a file in it");
    refused(await N()("folders.place", { resource: { type: "file", id: secret }, folderId: shelf }), /stays in that folder/, "a file in it onto a shared shelf");
    refused(await N()("files.move", { fileId: shelved, toFolderId: open.folderId }), /stays in that folder/, "a file already on a shelf");
  };
  await tries();
  good(await N()("files.delete", { fileId: trashed }), "to the Trash");
  refused(await N()("files.restore", { fileId: trashed, toFolderId: open.folderId }), /stays in that folder/, "back from the Trash elsewhere");
  assert.deepEqual(place(), before, "a refused move changed nothing");
  await shut("after the tries");

  up.child.kill("SIGKILL");
  up = await hold(dir);
  assert.deepEqual(place(), before, "nor after a hard stop");
  await shut("after a restart");
  await tries();

  good(await N()("files.restore", { fileId: trashed }), "back where it was");
  good(await N()("files.move", { fileId: secret, toFolderId: sub }), "inside the project it moves as always");
  good(await N()("files.move", { fileId: plain, toFolderId: closed.folderId }), "and into it");
  await shut("after moving inside");
});
