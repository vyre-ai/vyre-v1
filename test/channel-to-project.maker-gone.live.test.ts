// A closed channel whose maker is out of the chat still becomes a project: the first in line of those who are in it takes it over, also what a stop left half made. One project, for them and nobody else.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { seededDir, waitFor } from "./memory-live-kit.ts";
import { hold } from "./support/message-kill-server.ts";
import type { Held } from "./support/message-kill-server.ts";
import { as, join } from "./support/people.ts";
import type { Caller } from "./support/people.ts";

type Row = Record<string, string>;
const inDb = <T>(dir: string, readOnly: boolean, work: (db: DatabaseSync) => T, file = "modules.db"): T => {
  const db = new DatabaseSync(path.join(dir, file), { readOnly });
  db.exec("PRAGMA busy_timeout = 5000");
  try {
    return work(db);
  } finally {
    db.close();
  }
};
const rows = (dir: string, sql: string, ...args: string[]): Row[] => inDb(dir, true, (db) => db.prepare(sql).all(...args) as Row[]);

/** Where the server is killed while the maker makes the project themselves, and then once more while it changes hands; "" is a channel nobody ever began to move. */
const MOMENTS: Array<[string, string?]> = [
  [""],
  ["move-folder"],
  ["move-record"],
  ["move-project"],
  ["move-told"],
  ["move-done"],
  ["move-project", "move-record"],
  ["move-told", "move-heir"],
];

test("a closed channel whose maker left the chat", { concurrency: 9, timeout: 600_000 }, async (t) => {
  await Promise.all(
    MOMENTS.map(([point, again]) =>
      t.test(`${point || "never begun"}${again ? `, then ${again}` : ""}`, async (t) => {
        const dir = seededDir();
        let up: Held = await hold(dir);
        t.after(() => {
          up.child.kill("SIGKILL");
          fs.rmSync(dir, { recursive: true, force: true });
        });
        const owner = as(up.d, up.d.token);
        const noah = await join(up.d, owner, "Member", "noah", "noah");
        const lea = await join(up.d, owner, "Member", "lea", "lea");
        const maya = await join(up.d, owner, "Member", "maya", "maya");
        const tess = await join(up.d, owner, "Member", "tess", "tess");
        const his = as(up.d, noah.token);
        const out = await his("channels.create", { name: "margins", visibility: "invite", memberIds: [lea.id, tess.id] });
        assert.equal(out.status, 200, JSON.stringify(out.data));
        const { channelId, mainThreadId } = out.data.channel as { channelId: string; mainThreadId: string };
        assert.equal((await his("chat.post", { threadId: mainThreadId, body: "words of the maker" })).status, 200);
        if (point) {
          fs.writeFileSync(path.join(dir, "kill-at"), point);
          await his("projects.from_channel", { channelId }).catch(() => null);
        } else {
          assert.equal((await his("channels.members.remove", { channelId, personId: noah.id })).status, 200, "Noah leaves");
          up.child.kill("SIGKILL");
        }
        assert.equal(await up.gone, "SIGKILL", "the server was killed at that moment");
        fs.rmSync(path.join(dir, "kill-at"), { force: true });
        // the server goes on by itself soon after it starts, so leaving is written while it is down
        if (point)
          inDb(dir, false, (db) =>
            assert.equal(db.prepare("UPDATE chat_thread_member SET deleted_at = 1 WHERE thread = ? AND principal = ?").run(mainThreadId, noah.id).changes, 1),
          );

        if (again) {
          fs.writeFileSync(path.join(dir, "kill-at"), again);
          // the move goes on so soon that the server can be gone before it answers for the first time
          const ended = await hold(dir).then(
            (h) => ((up = h), h.gone),
            (e: Error) => /^the server ended \((\w+)\)/.exec(e.message)?.[1] ?? e.message,
          );
          assert.equal(ended, "SIGKILL", "killed again while it changed hands");
          fs.rmSync(path.join(dir, "kill-at"));
        }
        up = await hold(dir);
        const made = (await waitFor(
          async () =>
            rows(dir, "SELECT p.projectId, p.recordId, p.folderId FROM projects_project p JOIN projects_from_channel m ON m.recordId = p.recordId WHERE m.done = 1 AND p.channelId = ?", channelId)[0] ?? null,
          40_000,
          () => `the project is finished: ${JSON.stringify(rows(dir, "SELECT who, folderId, recordId, done FROM projects_from_channel"))}`,
        )) as Row;
        const reads = async (call: Caller): Promise<string> => {
          const all = [
            await call("projects.get", { projectId: made.projectId }),
            await call("records.get", { type: "project", recordId: made.recordId }),
            await call("files.folder.get", { folderId: made.folderId }),
            await call("chat.messages.list", { threadId: mainThreadId }),
          ];
          return all.map((r) => (r.status === 200 ? "y" : "n")).join("");
        };
        const hers = as(up.d, lea.token);
        assert.equal(await reads(hers), "yyyy", "Lea, the first in line");
        assert.equal(await reads(as(up.d, tess.token)), "yyyy", "Tess is in it too");
        assert.match(JSON.stringify((await hers("chat.messages.list", { threadId: mainThreadId })).data), /words of the maker/);
        assert.equal(await reads(as(up.d, up.d.token)), "nnnn", "the owner was never in it");
        assert.equal(await reads(as(up.d, maya.token)), "nnnn", "nor was Maya");
        assert.equal((await reads(as(up.d, noah.token))).slice(0, 3), "nnn", "Noah left, and has no project of it");
        const roles = rows(dir, "SELECT principal, role FROM projects_member WHERE projectId = ? ORDER BY role", made.projectId!);
        assert.deepEqual(roles.map((r) => [r.principal, r.role]), [[lea.id, "lead"], [tess.id, "member"]]);

        // every project record without a project gets one of its own from the sweep, so there may be no second record either
        const records = inDb(dir, true, (db) => db.prepare("SELECT id FROM rt_project WHERE deleted_at IS NULL").all(), "space.db");
        assert.equal(records.length, 1, "one record");
        assert.equal(rows(dir, "SELECT projectId FROM projects_project").length, 1, "one project");
        assert.deepEqual(rows(dir, "SELECT name FROM files_folder WHERE name LIKE 'New project%' AND deleted_at IS NULL"), [], "nothing half made is left");
      }),
    ),
  );
});

test("who takes a channel over whose maker left", { timeout: 600_000 }, async (t) => {
  const dir = seededDir();
  let up: Held = await hold(dir);
  t.after(() => {
    up.child.kill("SIGKILL");
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const owner = as(up.d, up.d.token);
  const noah = await join(up.d, owner, "Member", "noah", "noah");
  const gus = await join(up.d, owner, "Guest", "gus", "gus");
  const lea = await join(up.d, owner, "Member", "lea", "lea");
  const his = as(up.d, noah.token);
  const ids: Record<string, string> = {};
  for (const [name, visibility, memberIds] of [
    ["guestfirst", "invite", [gus.id, lea.id]],
    ["onlyguest", "invite", [gus.id]],
    ["empty", "invite", []],
    ["everybody", "public", [lea.id]],
  ] as const) {
    const out = await his("channels.create", { name, visibility, memberIds });
    assert.equal(out.status, 200, `${name} ${JSON.stringify(out.data)}`);
    ids[name] = out.data.channel.channelId;
    assert.equal((await his("channels.members.remove", { channelId: ids[name], personId: noah.id })).status, 200, `Noah leaves ${name}`);
  }
  up.child.kill("SIGKILL");
  await up.gone;
  up = await hold(dir);
  const spaceOwner = (await as(up.d, up.d.token)("spaces.get")).data.space.owner as string;
  const roles = (name: string): string[][] =>
    rows(dir, "SELECT m.principal, m.role FROM projects_member m JOIN projects_project p ON p.projectId = m.projectId JOIN projects_from_channel f ON f.recordId = p.recordId WHERE f.done = 1 AND p.channelId = ? ORDER BY m.role", ids[name]!).map((r) => [r.principal!, r.role!]);
  await waitFor(async () => (roles("guestfirst").length > 0 && roles("everybody").length > 0 ? true : null), 40_000, () => JSON.stringify([roles("guestfirst"), roles("everybody")]));
  assert.deepEqual(roles("guestfirst"), [[lea.id, "lead"]], "a guest is never the one, also when they came first, and stays in the chat only");
  assert.deepEqual(roles("everybody"), [[spaceOwner, "lead"], [lea.id, "member"]], "one that is open to everybody goes to the Space's owner");
  for (const name of ["onlyguest", "empty"]) {
    assert.deepEqual(roles(name), [], `${name} has nobody who can take it, so it stays a channel`);
    assert.notEqual((await as(up.d, up.d.token)("channels.get", { channelId: ids[name] })).status, 200, `and the owner still can not open ${name}`);
  }
});
