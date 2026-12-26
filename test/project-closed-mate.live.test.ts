// Whoever made a closed project is removed, or leaves. The AI teammate made for it, its instructions and what lies in its folder go to somebody of the project. The admin and the company's owner, who could
// open none of it before, get none of it.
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

process.env["VYRE_DEV_LICENSE"] = "1"; // leaving writes a task, and a task needs a licensed Space
const KINDS = ["projects", "files", "records", "channels", "agents", "automations"];

for (const how of ["is removed", "is removed, and the server stops halfway", "leaves"] as const)
  test(`the maker of a closed project ${how}: its AI teammates stay with its people`, { timeout: 300_000 }, async (t) => {
    const dir = seededDir();
    let up: Held = await hold(dir);
    t.after(() => {
      up.child.kill("SIGKILL");
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const rows = (sql: string, ...a: string[]): Array<Record<string, string>> => {
      const db = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
      db.exec("PRAGMA busy_timeout = 5000");
      try {
        return db.prepare(sql).all(...a) as Array<Record<string, string>>;
      } finally {
        db.close();
      }
    };
    const owner = as(up.d, up.d.token);
    const people = { ada: await join(up.d, owner, "Admin", "ada", "ada"), noah: await join(up.d, owner, "Member", "noah", "noah"), lea: await join(up.d, owner, "Member", "lea", "lea") };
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
    await ok(by("noah")("projects.members.set", { projectId, principal: people.lea.id, role: "lead" }), "lea leads it too");
    const mate = async (who: "noah" | "lea", name: string) => {
      const { agentId } = (await ok(by(who)("projects.teammates.create", { projectId, name, role: "member", brief: `brief of ${name}` }), `a teammate of ${who}`)).teammate;
      const folderId = String((await ok(by(who)("agents.get", { agentId }), "its folder")).agent.folderId);
      const file = await by("noah")("files.create", { name: `${name}.md`, folderId, content: { text: `plan of ${name}` } });
      return { agentId: String(agentId), folderId, file: file.status === 200 ? String(file.data.file.fileId) : null };
    };
    const his = await mate("noah", "Alfa");
    const hers = await mate("lea", "Beta");
    assert.ok(his.file, "noah keeps a file in the folder of his teammate");
    const opens = async (who: "ada" | "owner" | "lea"): Promise<string> => {
      const all = [
        await by(who)("projects.get", { projectId }),
        ...(await Promise.all([his, hers].flatMap((m) => [by(who)("agents.get", { agentId: m.agentId }), by(who)("files.folder.get", { folderId: m.folderId }), ...(m.file ? [by(who)("files.read", { fileId: m.file })] : [])]))),
      ];
      return all.map((r) => (r.status === 200 ? "y" : "n")).join("");
    };
    const none = "n".repeat(hers.file ? 7 : 6);
    t.diagnostic(`noah can keep a file with lea's teammate: ${hers.file !== null}`);
    assert.deepEqual([await opens("ada"), await opens("owner")], [none, none], "neither is in it before");

    const go = (): ReturnType<Caller> =>
      how === "leaves" ? by("noah")("spaces.leave", { confirm: true }) : by("ada")("members.remove", { personId: people.noah.id, plan: KINDS.map((kind) => ({ kind, action: "reassign", to: people.ada.id })) });
    if (how.endsWith("halfway")) {
      fs.writeFileSync(path.join(dir, "kill-at"), "heir-files");
      const answered = go().then((r) => `it answered ${r.status}`, () => up.gone);
      assert.equal(await Promise.race([up.gone, answered]), "SIGKILL", "the server was killed at that moment");
      fs.rmSync(path.join(dir, "kill-at"));
      up = await hold(dir);
      assert.deepEqual([await opens("ada"), await opens("owner")], [none, none], "nor halfway");
    }
    await ok(go(), how);
    assert.deepEqual([await opens("ada"), await opens("owner")], [none, none], "nor after");
    assert.equal(rows("SELECT ownerId FROM agents_agent WHERE id = ?", his.agentId)[0]!.ownerId, people.lea.id, "lea has the teammate");
    const got = await ok(by("lea")("agents.get", { agentId: his.agentId }), "lea opens it");
    assert.ok(JSON.stringify(got).includes("brief of Alfa"), "with its instructions");
    await ok(by("lea")("files.read", { fileId: his.file }), "and reads what lies in its folder");
  });
