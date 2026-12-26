// The server is killed at each bad moment while a closed channel becomes a project. Asked again, it finishes the same project: one record, one folder, everybody of the channel in it, and nobody else ever.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { seededDir, waitFor } from "./memory-live-kit.ts";
import { hold } from "./support/message-kill-server.ts";
import type { Held } from "./support/message-kill-server.ts";
import { as, join } from "./support/people.ts";
import type { Caller, Out } from "./support/people.ts";

const got = async (r: Promise<Out>, what: string) => {
  const out = await r;
  assert.equal(out.status, 200, `${what}: ${JSON.stringify(out.data)}`);
  return out.data;
};
const named = async (call: Caller, name: string): Promise<number> => {
  const { rows } = await got(call("records.query", { type: "project" }), "the project records");
  return (rows as unknown[]).filter((r) => JSON.stringify(r).includes(name)).length;
};
type Row = Record<string, string>;
const rows = (dir: string, sql: string, ...args: string[]): Row[] => {
  const db = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
  db.exec("PRAGMA busy_timeout = 5000");
  try {
    return db.prepare(sql).all(...args) as Row[];
  } finally {
    db.close();
  }
};

/** With this in front, the channel was put away before, and its project ends put away. */
const ASLEEP = "asleep ";
const MOMENTS = {
  "move-folder": "the folder is made and not yet remembered",
  "move-record": "the record is made and not yet remembered",
  "move-project": "the record is closed and the project is about to be written",
  "move-told": "the project is there and is about to be announced",
  "move-done": "everybody has their access and that is about to be remembered",
  [`${ASLEEP}move-told`]: "a channel that was put away: the project is there and is about to be announced",
  [`${ASLEEP}move-done`]: "a channel that was put away: its project is put away and that is about to be remembered",
};

test("a server killed while a closed channel becomes a project", { concurrency: 5, timeout: 600_000 }, async (t) => {
  await Promise.all(
    Object.entries(MOMENTS).map(([moment, what]) =>
      t.test(what, async (t) => {
        const asleep = moment.startsWith(ASLEEP);
        const point = moment.replace(ASLEEP, "");
        const dir = seededDir();
        let up: Held = await hold(dir);
        t.after(() => {
          up.child.kill("SIGKILL");
          fs.rmSync(dir, { recursive: true, force: true });
        });
        const maya = await join(up.d, as(up.d, up.d.token), "Member", "maya", "maya");
        const noah = await join(up.d, as(up.d, up.d.token), "Member", "noah", "noah");
        const before = await got(as(up.d, up.d.token)("channels.create", { name: "margins", visibility: "invite", memberIds: [maya.id] }), "the channel");
        const channelId = before.channel.channelId as string;
        if (asleep) await got(as(up.d, up.d.token)("channels.archive", { channelId }), "put away");

        fs.writeFileSync(path.join(dir, "kill-at"), point);
        await as(up.d, up.d.token)("projects.from_channel", { channelId }).catch(() => null);
        assert.equal(await up.gone, "SIGKILL", "the server was killed at that moment");
        fs.rmSync(path.join(dir, "kill-at"));

        up = await hold(dir);
        const owner = as(up.d, up.d.token);
        const hers = as(up.d, maya.token);
        const his = as(up.d, noah.token);
        assert.equal(await named(his, "margins"), 0, "what is half made tells nobody the channel's name");
        const again = () => owner("projects.from_channel", { channelId });
        const finished = () => rows(dir, "SELECT p.projectId, p.recordId, p.channelId, p.folderId FROM projects_project p JOIN projects_from_channel m ON m.channelId = p.channelId WHERE m.done = 1 AND p.channelId = ?", channelId)[0];
        // a project that is put away can only be read, so there the server has to finish by itself
        if (asleep) await waitFor(async () => finished() ?? null, 30_000, () => "the server finishes what it began");
        const made = asleep ? { ...finished() } : await got(again(), "asked again");
        await waitFor(
          async () => ((await hers("projects.get", { projectId: made.projectId })).status === 200 && (await hers("files.folder.get", { folderId: made.folderId })).status === 200 && (await named(hers, "margins")) === 1 ? true : null),
          30_000,
          () => "Maya can open the project, its folder and its record",
        );
        for (const [cap, input] of [
          ["projects.get", { projectId: made.projectId }],
          ["records.get", { type: "project", recordId: made.recordId }],
          ["files.folder.get", { folderId: made.folderId }],
          ["channels.get", { channelId }],
        ] as const)
          assert.notEqual((await his(cap, input)).status, 200, `Noah and ${cap}`);
        assert.equal(await named(his, "margins"), 0);

        assert.equal(await named(owner, "margins"), 1, "one record with that name");
        const projects = rows(dir, "SELECT * FROM projects_project WHERE recordId = ? OR channelId = ?", made.recordId, channelId);
        assert.equal(projects.length, 1, "one project");
        assert.equal(await named(owner, "New project"), 0, "nothing half made is left");
        assert.deepEqual(rows(dir, "SELECT name FROM files_folder WHERE name LIKE 'New project%'"), [], "no folder without a name is left");
        assert.equal(rows(dir, "SELECT 1 FROM projects_archived WHERE projectId = ?", made.projectId).length, asleep ? 1 : 0, "put away only when the channel was");
        if (asleep) {
          assert.equal((await again()).data.error?.details?.reason, "project_archived");
          await got(owner("projects.unarchive", { projectId: made.projectId }), "brought back");
        }
        assert.deepEqual(await got(again(), "a third time"), made);
      }),
    ),
  );
});
