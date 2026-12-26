// The server is killed while a channel becomes a project, and before it is finished somebody closes the channel and takes a person out of it. The project is for whoever the channel is for now.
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

const open = (dir: string, readOnly: boolean): DatabaseSync => {
  const db = new DatabaseSync(path.join(dir, "modules.db"), { readOnly });
  db.exec("PRAGMA busy_timeout = 5000");
  return db;
};
const CASES = [
  { point: "move-folder", again: true },
  { point: "move-project", again: false },
  { point: "move-told", again: true },
  { point: "move-done", again: false },
  { point: "move-done", again: true },
];

test("a channel that changed while it was becoming a project", { concurrency: 5, timeout: 600_000 }, async (t) => {
  await Promise.all(
    CASES.map(({ point, again }) =>
      t.test(`${point}, ${again ? "finished by asking again" : "finished by the server itself"}`, async (t) => {
        const dir = seededDir();
        let up: Held = await hold(dir);
        t.after(() => {
          up.child.kill("SIGKILL");
          fs.rmSync(dir, { recursive: true, force: true });
        });
        const maya = await join(up.d, as(up.d, up.d.token), "Member", "maya", "maya");
        const tess = await join(up.d, as(up.d, up.d.token), "Member", "tess", "tess");
        const noah = await join(up.d, as(up.d, up.d.token), "Member", "noah", "noah");
        const out = await as(up.d, up.d.token)("channels.create", { name: "margins", visibility: "public", memberIds: [maya.id, tess.id] });
        assert.equal(out.status, 200, JSON.stringify(out.data));
        const { channelId, mainThreadId } = out.data.channel as { channelId: string; mainThreadId: string };
        fs.writeFileSync(path.join(dir, "kill-at"), point);
        await as(up.d, up.d.token)("projects.from_channel", { channelId }).catch(() => null);
        assert.equal(await up.gone, "SIGKILL", "the server was killed at that moment");
        fs.rmSync(path.join(dir, "kill-at"));

        // the server finishes by itself soon after it starts, so what people did before that is written while it is down
        const db = open(dir, false);
        assert.equal(db.prepare("UPDATE chat_channel SET visibility = 'invite' WHERE id = ?").run(channelId).changes, 1);
        assert.equal(db.prepare("UPDATE chat_thread_member SET deleted_at = 1 WHERE thread = ? AND principal = ?").run(mainThreadId, tess.id).changes, 1);
        db.close();

        up = await hold(dir);
        const owner = as(up.d, up.d.token);
        if (again) await owner("projects.from_channel", { channelId });
        const made = await waitFor(
          async () => {
            const db = open(dir, true);
            try {
              return db.prepare("SELECT p.projectId, p.recordId, p.folderId FROM projects_project p JOIN projects_from_channel m ON m.recordId = p.recordId WHERE m.done = 1 AND p.channelId = ?").get(channelId) ?? null;
            } finally {
              db.close();
            }
          },
          60_000,
          () => "the project is finished",
        ) as { projectId: string; recordId: string; folderId: string };
        const reads = async (call: Caller): Promise<string> => {
          const all = [
            await call("projects.get", { projectId: made.projectId }),
            await call("records.get", { type: "project", recordId: made.recordId }),
            await call("files.folder.get", { folderId: made.folderId }),
          ];
          return all.map((r) => (r.status === 200 ? "y" : "n")).join("");
        };
        assert.equal(await reads(owner), "yyy", "its maker");
        assert.equal(await reads(as(up.d, maya.token)), "yyy", "Maya is still in the channel");
        assert.equal(await reads(as(up.d, tess.token)), "nnn", "Tess was taken out");
        assert.equal(await reads(as(up.d, noah.token)), "nnn", "Noah could read it only while it was open");
      }),
    ),
  );
});
