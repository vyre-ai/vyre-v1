// The automatic entry (ticket 739), in a real agent turn: the same action of ours fails twice and the admins get one task, filed by the server, with none of the words the agent used.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { boot, connect, newAgent, say, seededDir } from "./memory-live-kit.ts";
import { ok } from "./member-key-kit.ts";

test("an action of ours that fails twice in one turn becomes one task without any words of the chat", { timeout: 180_000 }, async (t) => {
  const dir = seededDir();
  const d = await boot(dir, undefined, undefined, { now: () => Date.now() });
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await connect(d);
  const agent = await newAgent(d, "Office helper");
  const files = (fs.readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith(".db"));
  let broke = 0;
  for (const f of files) {
    const db = new DatabaseSync(path.join(dir, f));
    db.exec("PRAGMA busy_timeout = 5000");
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get("notes_notes")) {
      db.exec("ALTER TABLE notes_notes RENAME TO notes_notes_away");
      broke++;
    }
    db.close();
  }
  assert.equal(broke, 1, "one table taken away, so notes.list really fails");
  const faults = async () => {
    const r = (await ok(d, d.token, "tasks.list", { scope: "all", limit: 200 })) as { tasks?: { title: string }[]; items?: { title: string }[] };
    return (r.tasks ?? r.items ?? []).filter((x) => x.title.startsWith("Vyre failed"));
  };
  const line = `TOOL notes_list {"q":"PAT-NEEDLE"}`;
  const once = await say(d, agent.id, line, "w1");
  console.log(`>> once: ${once.reply.slice(0, 500)}`);
  assert.equal((await faults()).length, 0, "one failure alone files nothing");
  const twice = await say(d, agent.id, `${line}\n${line}\n${line}`, "w2");
  console.log(`>> twice: ${twice.reply.slice(0, 500)}`);
  const filed = await faults();
  console.log(`>> filed: ${JSON.stringify(filed).slice(0, 1200)}`);
  assert.equal(filed.length, 1, "one entry");
  assert.ok(!JSON.stringify(filed).includes("NEEDLE"), "no words of the chat");
});
