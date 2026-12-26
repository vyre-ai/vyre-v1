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
  const readsShelved = async (): Promise<number> => (await as(up.d, max.token)("files.read", { fileId: shelved })).status;
  await until("another member reads it on the shelf", async () => (await readsShelved()) === 200);
  good(await N()("access.audience_set", { resource: { type: "record", id: late.recordId }, audience: "added" }), "close the late one");
  assert.notEqual(await readsShelved(), 200, "closing the project closes its file on the shelf in the same step");
  // only a folder inside an open project is closed: its file comes off the shelf, and nothing of it is put there again
  const wages = good(await N()("files.folder.create", { parentId: open.folderId, name: "wages" }), "a folder to close").folder.folderId as string;
  const pay = await write(wages, "pay.md");
  good(await N()("folders.place", { resource: { type: "file", id: pay }, folderId: shelf }), "pay on the shelf");
  const readsPay = async (): Promise<number> => (await as(up.d, max.token)("files.read", { fileId: pay })).status;
  await until("another member reads pay on the shelf", async () => (await readsPay()) === 200);
  good(await N()("access.audience_set", { resource: { type: "folder", id: wages }, audience: "added" }), "close the inner folder");
  assert.notEqual(await readsPay(), 200, "closing the inner folder closes its file on the shelf in the same step");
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
  const outside = (await project("Elsewhere")).folderId;
  const payTries = async (): Promise<void> => {
    refused(await N()("folders.place", { resource: { type: "file", id: pay }, folderId: shelf }), /stays in that project/, "pay back on the shelf");
    refused(await N()("files.move", { fileId: pay, toFolderId: outside }), /stays in that project/, "pay out of the project");
    assert.notEqual(await readsPay(), 200, "pay is still closed");
  };
  await payTries();
  good(await N()("files.delete", { fileId: trashed }), "to the Trash");
  refused(await N()("files.restore", { fileId: trashed, toFolderId: open.folderId }), /stays in that folder/, "back from the Trash elsewhere");
  assert.deepEqual(place(), before, "a refused move changed nothing");
  await shut("after the tries");

  up.child.kill("SIGKILL");
  up = await hold(dir);
  assert.deepEqual(place(), before, "nor after a hard stop");
  await shut("after a restart");
  assert.notEqual(await readsShelved(), 200, "nor is the file from the shelf open after a restart");
  await tries();
  await payTries();

  good(await N()("files.restore", { fileId: trashed }), "back where it was");
  good(await N()("files.move", { fileId: secret, toFolderId: sub }), "inside the project it moves as always");
  good(await N()("files.move", { fileId: plain, toFolderId: closed.folderId }), "and into it");
  await shut("after moving inside");

  // what an older version left behind: the closed project's folder moved into an open one, and an open project's folder moved into a closed place
  const other = await project("Otheropen");
  const mixed = await project("Mixed");
  const plainOpen = await project("Plainopen");
  good(await N()("access.audience_set", { resource: { type: "record", id: mixed.recordId }, audience: "added" }), "close it too");
  // nobody shares Plainopen by hand: its readers, a second admin among them, have only their role
  const ada = await join(up.d, as(up.d, up.d.token), "Admin", "ada", "Ada");
  const mixedSeen = async (who: string): Promise<number> => (await as(up.d, who)("files.folder.get", { folderId: mixed.folderId })).status;
  // the admin and Max only read the open one: tied back, the admin gets Manage, and that must not keep it open to Max
  const admin = rows("SELECT id FROM access_principals WHERE id LIKE 'usr_%' AND name LIKE 'Adam%'")[0]?.id as string;
  for (const [id, level] of [[admin, "view"], [max.id, "view"]] as const)
    good(await N()("access.share", { resource: { type: "folder", id: open.folderId }, subject: { kind: "person", id }, level }), "share the open one");
  const exposed = async (): Promise<number> => (await as(up.d, max.token)("files.folder.get", { folderId: open.folderId })).status;
  await until("Max opens the open one", async () => (await exposed()) === 200);
  const TITLE = "A files folder was moved out of its project and no longer follows it: check who can open it";
  for (const [recordId, title] of [[closed.recordId, TITLE], [other.recordId, TITLE], [closed.recordId, "Paint the wall"]] as const)
    good(await N()("tasks.create", { title, recordId, assigned: { kind: "person", id: noah.id } }), "what the lead was asked");
  up.child.kill("SIGKILL");
  await new Promise((r) => setTimeout(r, 300));
  const db = new DatabaseSync(path.join(dir, "modules.db"));
  const under = (id: string, parent: string): void =>
    void db.prepare("UPDATE access_resources SET parent_id = ?, row_json = json_set(row_json, '$.parent_id', ?) WHERE id = ?").run(parent, parent, id);
  under(closed.folderId, open.folderId);
  under(other.folderId, late.folderId);
  under(mixed.folderId, plainOpen.folderId);
  // the version before this one has looked already, and asked
  db.prepare("DELETE FROM projects_sweeps WHERE name = 'tie-strays-v2'").run();
  db.prepare("INSERT OR IGNORE INTO projects_sweeps (name, done_at) VALUES ('tie-strays-v1', 1)").run();
  db.close();
  up = await hold(dir);
  const parentOf = (id: string): unknown => rows("SELECT parent_id FROM access_resources WHERE id = ?", id)[0]?.parent_id;
  await until("the first start went through them", () => rows("SELECT name FROM projects_sweeps WHERE name = 'tie-strays-v2'").length === 1);
  assert.equal(parentOf(closed.folderId), closed.recordId, "tied back to its project");
  await shut("after the start that repairs old moves");
  assert.equal(parentOf(other.folderId), late.folderId, "tying this one back would open it, so it is left");
  assert.equal(parentOf(mixed.folderId), mixed.recordId, "the admins could open it by their role, so closing it lets nobody new in");
  assert.notEqual(await mixedSeen(max.token), 200, "and the company no longer opens it");
  assert.equal(await mixedSeen(ada.token), 200, "the second admin still does");
  good(await N()("files.read", { fileId: secret }), "its owner still reads what is in it");
  const mine = good(await N()("tasks.list", { scope: "mine" }), "Noah's tasks").tasks as { title: string; recordId?: string; state: string }[];
  const open_ = mine.filter((x) => x.state !== "canceled" && x.state !== "done").map((x) => [x.title, x.recordId]);
  assert.deepEqual(open_.filter(([title]) => title === TITLE), [[TITLE, other.recordId]], "the answered question is gone, the other stands once");
  assert.ok(open_.some(([title]) => title === "Paint the wall"), "and nothing else was taken away");

  // a company no version has looked at yet: the lead is asked
  up.child.kill("SIGKILL");
  await new Promise((r) => setTimeout(r, 300));
  const again = new DatabaseSync(path.join(dir, "modules.db"));
  again.prepare("DELETE FROM projects_sweeps WHERE name LIKE 'tie-strays-%'").run();
  again.close();
  up = await hold(dir);
  await until("it is looked at", () => rows("SELECT name FROM projects_sweeps WHERE name = 'tie-strays-v2'").length === 1);
  const asked = (good(await N()("tasks.list", { scope: "mine" }), "Noah's tasks").tasks as { title: string; recordId?: string }[]).filter((x) => x.title === TITLE && x.recordId === other.recordId);
  assert.equal(asked.length, 2, "its lead is asked to look");
});
