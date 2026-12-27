// A closed project that got two folders is put right at the next start, on a real server: its people open every file in the project's own folder, and nobody else does. When a move would change who can open a file (an outside share, a web page, a cloud connection), or take files out of a code repository, both folders stay as they were.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { seededDir } from "./memory-live-kit.ts";
import { hold } from "./support/message-kill-server.ts";
import { as, join } from "./support/people.ts";
import type { Caller, Out } from "./support/people.ts";

const good = (r: Out, what: string): Out["data"] => {
  assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.data).slice(0, 300)}`);
  return r.data;
};

test("a closed project with two folders gets all its files in one", { timeout: 170_000 }, async (t) => {
  const dir = seededDir();
  let up = await hold(dir);
  t.after(() => {
    up.child.kill("SIGKILL");
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const owner = (): Caller => as(up.d, up.d.token);
  const noah = await join(up.d, owner(), "Member", "noah", "Noah");
  const mate = await join(up.d, owner(), "Member", "mate", "Mate");
  const max = await join(up.d, owner(), "Member", "max", "Max");
  const N = (): Caller => as(up.d, noah.token);
  const reads = async (token: string, fileId: string): Promise<boolean> => (await as(up.d, token)("files.read", { fileId })).status === 200;
  const pageOf = async (recordId: string): Promise<unknown> => good(await N()("records.get", { type: "project", recordId }), "the page").record.fields.folder;
  const open = (good(await N()("projects.create", { type: "project", title: "Open" }), "an open project") as { folderId: string }).folderId;
  const two = async (title: string) => {
    const p = good(await N()("projects.create", { type: "project", title, members: [{ principal: mate.id, role: "member" }] }), title) as { recordId: string; folderId: string };
    good(await N()("access.audience_set", { resource: { type: "record", id: p.recordId }, audience: "added" }), "close it");
    const { parentId } = good(await owner()("files.folder.get", { folderId: open }), "where project folders are").folder;
    const second = good(await owner()("files.folder.create", { parentId, name: `${title} second` }), "a second folder").folder.folderId as string;
    const write = async (folderId: string, words: string): Promise<string> =>
      good(await (folderId === p.folderId ? N() : owner())("files.create", { folderId, name: "Plan.md", content: { text: words } }), words).file.fileId as string;
    const files = [await write(p.folderId, "own"), await write(second, "second")] as const;
    good(await N()("records.update", { type: "project", recordId: p.recordId, patch: { folder: second } }), "the page names it");
    return { ...p, second, files };
  };
  const shut = await two("Zebra");
  const shared = await two("Outsider");
  good(await N()("access.share", { resource: { type: "folder", id: shared.folderId }, subject: { kind: "person", id: max.id }, level: "view" }), "its own folder is shared with Max");
  assert.equal(await reads(max.token, shared.files[0]), true, "Max reads what is in it");
  const given = await two("Given");
  good(await owner()("access.share", { resource: { type: "folder", id: given.second }, subject: { kind: "person", id: max.id }, level: "view" }), "its second folder is shared with Max");
  const paged = await two("Paged");
  good(await N()("sites.artifact_publish", { title: "Own page", folderId: paged.folderId }), "a web page from its own folder");
  const secondPage = await two("Secondpage");
  good(await owner()("sites.artifact_publish", { title: "Second page", folderId: secondPage.second }), "a web page from its second folder");
  const cloud = await two("Cloud");
  const repo = await two("Repo");
  good(await owner()("git.init", { folderId: repo.second }), "its second folder is a code repository");
  good(await owner()("git.commit", { folderId: repo.second, message: "First" }), "with its file saved in it");
  // started by every change of a project
  const flow = good(
    await N()("automations.create", {
      name: "On a project",
      definition: {
        triggers: [{ key: "record_change", config: {}, filter: { type: "project", op: "updated" } }],
        nodes: [{ id: "a", key: "records.create", title: "Make a contact", input: { type: "contact", fields: { name: "Started" } } }],
      },
    }),
    "an automation",
  ).automation.id as string;
  good(await N()("automations.set_enabled", { automationId: flow, enabled: true }), "turned on");
  const kept = { shared, given, paged, secondPage, cloud, repo };

  // as the fault left it: the second folder hangs under the page, and the page's own row names it
  up.child.kill("SIGKILL");
  await up.gone;
  const db = new DatabaseSync(path.join(dir, "modules.db"));
  // connected to Dropbox: the row a connection leaves, because no test signs in to a real one
  db.prepare(
    "INSERT INTO mounts_mount (id, folder_id, kind, name, mode, review_changes, state, owner, created_at, updated_at) VALUES ('mnt_test', ?, 'dropbox', 'Cloud', 'two_way', 0, 'ok', ?, 1, 1)",
  ).run(cloud.folderId, noah.id);
  for (const p of [shut, ...Object.values(kept)]) {
    const tied = db.prepare("UPDATE access_resources SET parent_id = ?, row_json = json_set(row_json, '$.parent_id', ?) WHERE id = ?").run(p.recordId, p.recordId, p.second);
    assert.equal(tied.changes, 1);
    db.prepare("INSERT OR REPLACE INTO projects_record_files (record_id, folder_id) VALUES (?, ?)").run(p.recordId, p.second);
  }
  db.close();
  up = await hold(dir);
  for (let i = 0; i < 160 && (await pageOf(shut.recordId)) !== shut.folderId; i++) await new Promise((r) => setTimeout(r, 125));
  assert.equal(await pageOf(shut.recordId), shut.folderId, "the page names the project's own folder");
  const names = async (): Promise<string[]> => (good(await as(up.d, mate.token)("files.list", { folder: shut.folderId }), "a member lists it").files as { name: string }[]).map((f) => f.name).sort();
  for (let i = 0; i < 80 && (await names()).length < 2; i++) await new Promise((r) => setTimeout(r, 125));
  assert.deepEqual(await names(), ["Plan 2.md", "Plan.md"]);
  for (const f of shut.files) {
    assert.equal(await reads(mate.token, f), true, "the project's people read it");
    assert.equal(await reads(max.token, f), false, "nobody else does");
  }
  // the job says why it left each one alone, so it has looked at all of them
  const lies = (fileId: string): string => {
    const now = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
    try {
      return (now.prepare("SELECT folder_id FROM files_file WHERE id = ?").get(fileId) as { folder_id: string }).folder_id;
    } finally {
      now.close();
    }
  };
  const WHY = {
    shared: "cannot open the project",
    given: "shared in another way",
    paged: "a web page or a connected cloud folder",
    secondPage: "a web page or a connected cloud folder",
    cloud: "a web page or a connected cloud folder",
    repo: "a code repository",
  };
  const said = (recordId: string): string => {
    const logs = new DatabaseSync(path.join(dir, "logs.db"), { readOnly: true });
    try {
      return (logs.prepare("SELECT msg FROM logs WHERE msg LIKE '%keeps its two folders%' AND attrs LIKE ?").all(`%${recordId}%`) as { msg: string }[]).map((l) => l.msg).join("; ");
    } finally {
      logs.close();
    }
  };
  for (const [what, why] of Object.entries(WHY)) {
    const { recordId } = kept[what as keyof typeof kept];
    for (let i = 0; i < 160 && said(recordId) === ""; i++) await new Promise((r) => setTimeout(r, 125));
    assert.match(said(recordId), new RegExp(why), what);
  }
  for (const [what, p] of Object.entries(kept)) {
    assert.equal(await pageOf(p.recordId), p.second, `${what}: the page is left as it was`);
    assert.equal(lies(p.files[1]), p.second, `${what}: its files stay`);
  }
  assert.equal(good(await owner()("git.status", { folderId: repo.second }), "the repository").clean, true, "the repository misses no file");
  assert.equal(await reads(max.token, given.files[1]), true, "Max still reads what was shared with them");
  assert.equal(await reads(max.token, shared.files[1]), false, "and Max does not read what is in the second folder");
  // the repair started nobody's automation, and an ordinary edit after it does
  good(await N()("records.update", { type: "project", recordId: shut.recordId, patch: { title: "Zebra again" } }), "an ordinary edit");
  const starts = (): string[] => {
    const now = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
    try {
      return (now.prepare("SELECT payload FROM automations_runs WHERE automation_id = ? ORDER BY started_at").all(flow) as { payload: string }[]).map((r) => r.payload);
    } finally {
      now.close();
    }
  };
  for (let i = 0; i < 160 && !starts().some((s) => s.includes("Zebra again")); i++) await new Promise((r) => setTimeout(r, 125));
  assert.equal(starts().filter((s) => s.includes("Zebra again")).length, 1, "an ordinary edit starts it");
  assert.deepEqual(starts().filter((s) => s.includes(shut.folderId) && !s.includes("Zebra again")), [], "the repair does not");
});
