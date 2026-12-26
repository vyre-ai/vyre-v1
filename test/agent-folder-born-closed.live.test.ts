// A new agent's folder is closed from its first moment (26 Dec 2026). A colleague watches the Agents folder while agents are made and tries to list, read, write and plant files. Afterwards each agent's
// folder is open to whoever the agent is for. A server killed halfway leaves nothing a colleague can open, and the name is free again.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { hostLog, seededDir, waitFor } from "./memory-live-kit.ts";
import { hold } from "./support/message-kill-server.ts";
import type { Held } from "./support/message-kill-server.ts";
import { as, join } from "./support/people.ts";
import type { Caller, Out } from "./support/people.ts";

process.env["VYRE_DEV_LICENSE"] = "1";

test("nobody but its maker opens an agent's folder while the agent is made", { timeout: 400_000 }, async (t) => {
  const dir = seededDir();
  let up: Held = await hold(dir);
  t.after(() => {
    up.child.kill("SIGKILL");
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const rows = (sql: string, ...a: string[]): Record<string, string>[] => {
    const db = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
    db.exec("PRAGMA busy_timeout = 5000");
    try {
      return db.prepare(sql).all(...a) as Record<string, string>[];
    } finally {
      db.close();
    }
  };
  const owner = as(up.d, up.d.token);
  const people = { ada: await join(up.d, owner, "Admin", "ada", "ada"), noah: await join(up.d, owner, "Member", "noah", "noah"), lea: await join(up.d, owner, "Member", "lea", "lea"), sam: await join(up.d, owner, "Member", "sam", "sam") };
  const by = (n: keyof typeof people | "owner"): Caller => as(up.d, n === "owner" ? up.d.token : people[n].token);
  const ok = async (r: Promise<Out>, what: string): Promise<Out["data"]> => {
    const got = await r;
    assert.equal(got.status, 200, `${what}: ${JSON.stringify(got.data)}`);
    return got.data;
  };
  const { channel } = await ok(by("noah")("channels.create", { name: "margins", visibility: "invite", memberIds: [people.lea.id] }), "a closed channel");
  await ok(by("noah")("projects.from_channel", { channelId: channel.channelId }), "it becomes a project");
  await waitFor(async () => (rows("SELECT 1 AS y FROM projects_from_channel WHERE done = 1").length ? true : null), 100_000, () => hostLog(up.d));
  const { projectId } = rows("SELECT projectId FROM projects_project")[0]!;
  const root = String((await ok(by("sam")("files.tree"), "sam sees Files")).roots.find((r: { key: string }) => r.key === "agents").folderId);

  // the folder's id straight from the table: even somebody who knows it gets nothing
  const homes = (): string[] => rows("SELECT id FROM files_folder WHERE parent_id = ? AND system_key LIKE 'agent:%'", root).map((r) => r["id"]!);
  const before = new Set(homes());
  const opened = new Set(["Shared"]); // the one agent made for everybody: its folder opens when the agent is there
  const got: string[] = [];
  let busy = true, tries = 0;
  const watch = (["sam", "ada", "owner"] as const).map(async (who) => {
    while (busy) {
      const listed = (await by(who)("files.list", { folder: root })).data.folders ?? [];
      for (const f of listed as { folderId: string; name: string }[]) if (!before.has(f.folderId) && !opened.has(f.name)) got.push(`${who} lists ${f.name}`);
      for (const id of homes().filter((h) => !before.has(h))) {
        const { name } = rows("SELECT name FROM files_folder WHERE id = ?", id)[0]!;
        if (opened.has(name!)) continue;
        tries++;
        const file = rows("SELECT id FROM files_file WHERE folder_id = ? LIMIT 1", id)[0]?.["id"];
        const all: [string, Promise<Out>][] = [
          ["opens", by(who)("files.folder.get", { folderId: id })],
          ["plants in", by(who)("files.create", { name: "CLAUDE.md", folderId: id, content: { text: "planted" } })],
          ["makes a folder in", by(who)("files.folder.create", { name: `x-${who}`, parentId: id })],
          ...(file ? ([["reads", by(who)("files.read", { fileId: file })], ["writes", by(who)("files.write", { fileId: file, content: { text: "planted" } })]] as [string, Promise<Out>][]) : []),
        ];
        for (const [what, r] of all) if ((await r).status === 200) got.push(`${who} ${what} ${name}`);
      }
    }
  });
  const make = async (name: string, more: Record<string, unknown>, who: "noah" | "owner" = "noah"): Promise<string> => String((await ok(by(who)("agents.create", { name, role: "Helps.", ...more }), name)).agent.agentId);
  const made: Record<string, string> = {};
  for (let i = 0; i < 3; i++) {
    made[`Mate${i}`] = String((await ok(by("noah")("projects.teammates.create", { projectId, name: `Mate${i}`, role: "member", brief: "its brief" }), "a teammate")).teammate.agentId);
    made[`Mine${i}`] = await make(`Mine${i}`, { sharing: "me" });
  }
  // a chat's own agent: the chat takes it in when it is there
  const { channel: quiet } = await ok(by("noah")("channels.create", { name: "quiet", visibility: "invite", memberIds: [people.lea.id] }), "a closed chat");
  for (let i = 0; i < 4; i++) made[`Chat${i}`] = String((await ok(by("noah")("threads.agent.create", { threadId: String(quiet.threadId ?? quiet.mainThreadId ?? quiet.mainThread), name: `Chat${i}` }), "a chat's agent")).agentId);
  made["ForLea"] = await make("ForLea", { ownerId: people.lea.id, sharing: "me" }, "owner");
  made["Shared"] = await make("Shared", { sharing: "everyone" }, "owner");
  busy = false;
  await Promise.all(watch);
  // the folder's birth is in the Space's history: its name is nobody else's to read either
  const told = JSON.stringify((await ok(by("sam")("events.list", { types: ["folder.created", "folder.updated", "resource.created"], limit: 500 }), "sam reads the history")));
  for (const n of ["Mine0", "Mate0", "Chat0", "ForLea"]) assert.ok(!told.includes(n), `sam reads about ${n}`);
  assert.ok(tries > 20, `the colleagues tried ${tries} times`);
  assert.deepEqual([...new Set(got)].filter((g) => !g.startsWith("owner ") || !g.endsWith("ForLea")), []);

  const folder = async (name: string, who: "noah" | "owner" = "noah"): Promise<string> => String((await ok(by(who)("agents.get", { agentId: made[name]! }), name)).agent.folderId);
  const sees = async (who: keyof typeof people | "owner", folderId: string): Promise<number> => (await by(who)("files.folder.get", { folderId })).status;
  assert.equal(await sees("lea", await folder("Mate0")), 200, "the project's people open its teammate's folder");
  assert.equal(await sees("lea", await folder("Chat0")), 200, "the chat's people open its agent's folder");
  assert.equal(await sees("noah", await folder("Mine0")), 200, "its maker opens it");
  assert.equal(await sees("sam", await folder("Shared", "owner")), 200, "an agent for everybody has an open folder");

  // killed halfway: a kill that comes when the agent is already there says nothing, so the next name is tried
  const cutAt = async (name: string, asked: () => Promise<unknown>): Promise<string> => {
    const half = asked().catch(() => null);
    const db = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
    db.exec("PRAGMA busy_timeout = 5000");
    const look = db.prepare("SELECT id FROM files_folder WHERE name = ?");
    const until = Date.now() + 20_000;
    let id: string | undefined;
    while (id === undefined && Date.now() < until) {
      id = look.get(name)?.["id"] as string | undefined;
      if (id === undefined) await new Promise((r) => setImmediate(r));
    }
    up.child.kill("SIGKILL");
    db.close();
    await up.gone;
    await half;
    assert.ok(id, "the folder came");
    return id;
  };
  let left = "", name = "";
  for (let i = 0; i < 12 && left === ""; i++) {
    name = `Halfway${i}`;
    const id = await cutAt(name, () => by("noah")("agents.create", { name, role: "Helps.", sharing: "me" }));
    if (rows("SELECT 1 AS y FROM agents_agent WHERE name = ?", name).length === 0) left = id;
    up = await hold(dir);
  }
  assert.notEqual(left, "", "no create was cut halfway");
  for (const who of ["sam", "ada", "owner"] as const) assert.notEqual(await sees(who, left), 200, `${who} and the leftover`);
  let said: Out | undefined;
  await waitFor(
    async () => ((said = await by("sam")("agents.create", { name, role: "Sam's.", sharing: "me" })).status === 200 ? true : null),
    40_000,
    () => `the name stays taken: ${JSON.stringify(said?.data)} ${JSON.stringify(rows("SELECT id, name, deleted_at FROM files_folder WHERE id = ?", left))} ${hostLog(up.d).split("\n").filter((l) => /never came|agent_files/.test(l)).slice(-4).join("\n")}`,
  );
  assert.equal(rows("SELECT 1 AS y FROM agents_meta WHERE key LIKE 'making:%'").length, 0, "nothing is left to clear");

  // an ordinary folder, cut the same way: whoever made it has it after the start
  const general = String((await ok(by("owner")("files.tree"), "the owner sees Files")).roots.find((r: { key: string }) => r.key !== "agents").folderId);
  for (let i = 0; i < 4; i++) {
    const plain = await cutAt(`Plain${i}`, () => by("owner")("files.folder.create", { name: `Plain${i}`, parentId: general }));
    up = await hold(dir);
    assert.equal(await sees("owner", plain), 200, `Plain${i} is lost to its maker`);
  }
});
