// While an AI teammate or a private agent is being made, other people use the server. Its folder still becomes its person's (the project's), never the company's. A folder that an earlier build wrote
// down as the company owner's closes at the next start.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { hostLog, seededDir, waitFor } from "./memory-live-kit.ts";
import { hold } from "./support/message-kill-server.ts";
import type { Held } from "./support/message-kill-server.ts";
import { as, join } from "./support/people.ts";
import type { Caller } from "./support/people.ts";

process.env["VYRE_DEV_LICENSE"] = "1";

test("the folder of an agent in a closed project is not the company owner's, whoever lists files while it is made", { timeout: 300_000 }, async (t) => {
  const dir = seededDir();
  let up: Held = await hold(dir);
  t.after(() => {
    up.child.kill("SIGKILL");
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const inDb = <T>(readOnly: boolean, run: (db: DatabaseSync) => T): T => {
    const db = new DatabaseSync(path.join(dir, "modules.db"), { readOnly });
    db.exec("PRAGMA busy_timeout = 5000");
    try {
      return run(db);
    } finally {
      db.close();
    }
  };
  const rows = (sql: string, ...a: string[]) => inDb(true, (db) => db.prepare(sql).all(...a) as Array<Record<string, string>>);
  const owner = as(up.d, up.d.token);
  const people = { ada: await join(up.d, owner, "Admin", "ada", "ada"), noah: await join(up.d, owner, "Member", "noah", "noah"), lea: await join(up.d, owner, "Member", "lea", "lea"), sam: await join(up.d, owner, "Member", "sam", "sam") };
  const by = (n: keyof typeof people | "owner"): Caller => as(up.d, n === "owner" ? up.d.token : people[n].token);
  const ok = async (r: ReturnType<Caller>, what: string): Promise<Awaited<ReturnType<Caller>>["data"]> => {
    const got = await r;
    assert.equal(got.status, 200, `${what}: ${JSON.stringify(got.data)}`);
    return got.data;
  };
  const { channel } = await ok(by("noah")("channels.create", { name: "margins", visibility: "invite", memberIds: [people.lea.id] }), "a closed channel");
  await ok(by("noah")("projects.from_channel", { channelId: channel.channelId }), "it becomes a project");
  await waitFor(async () => (rows("SELECT 1 AS y FROM projects_from_channel WHERE done = 1").length ? true : null), 100_000, () => hostLog(up.d));
  const { projectId } = rows("SELECT projectId FROM projects_project")[0]!;

  const others = ["owner", "ada", "sam"] as const;
  let busy = true;
  const noise = Promise.all(
    others.map(async (who) => {
      while (busy) await by(who)("files.list", {});
    }),
  );
  const made: string[] = [];
  for (let i = 0; i < 4; i++) made.push(String((await ok(by("noah")("projects.teammates.create", { projectId, name: `Mate${i}`, role: "member", brief: "its brief" }), "a teammate")).teammate.agentId));
  const alone = String((await ok(by("noah")("agents.create", { name: "Mine", role: "Helps.", sharing: "me" }), "an agent of noah's own")).agent.agentId);
  busy = false;
  await noise;

  const folder = async (agentId: string): Promise<string> => String((await ok(by("noah")("agents.get", { agentId }), "noah opens it")).agent.folderId);
  const folders = await Promise.all([...made, alone].map(folder));
  const shut = async (when: string): Promise<void> => {
    for (const [i, folderId] of folders.entries()) {
      const got = await Promise.all(
        others.flatMap((who) => [by(who)("files.folder.get", { folderId }), by(who)("files.create", { name: `from-${who}.md`, folderId, content: { text: "planted" } })]),
      );
      assert.ok(!got.some((r) => r.status === 200), `${when}, folder ${i}: ${got.map((r) => r.status)}`);
      await ok(by("noah")("files.folder.get", { folderId }), `${when}, noah opens folder ${i}`);
    }
    for (const folderId of folders.slice(0, made.length)) await ok(by("lea")("files.folder.get", { folderId }), `${when}, lea is in the project`);
  };
  await shut("just made");

  up.child.kill("SIGKILL");
  await up.gone;
  const boss = rows(`SELECT "owner_id" AS id FROM access_resources WHERE "type" = 'space'`)[0]!.id;
  inDb(false, (db) => {
    for (const id of folders) assert.equal(db.prepare(`UPDATE access_resources SET "owner_id" = ? WHERE "id" = ?`).run(boss!, id).changes, 1);
  });
  up = await hold(dir);
  await shut("written down as the owner's by an earlier build");
});
