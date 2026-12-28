// A person types a key at every other door that keeps words, on a real server: each door takes the call, the key is in their own Vault, and no table of any database and no file of the company holds it.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { boot, call, connect, hostLog, makeAgent, scriptedModel, seededDir } from "./support/live.ts";
import { as, join } from "./support/people.ts";

/** A made-up key, new each time so each door is told apart. */
const newKey = (): string => {
  for (;;) {
    const s = randomBytes(60).toString("base64").replace(/[^A-Za-z0-9]/g, "").slice(0, 36);
    if (s.length === 36 && new Set(s).size > 14) return ["ghp", s].join("_");
  }
};

/** Where this word stands in a database: table and column. */
function places(file: string, word: string): string[] {
  const db = new DatabaseSync(file, { readOnly: true });
  const found: string[] = [];
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
    for (const col of db.prepare("SELECT name FROM pragma_table_info(?)").all(name) as { name: string }[])
      if (db.prepare(`SELECT 1 FROM "${name}" WHERE instr(CAST("${col.name}" AS TEXT), ?) > 0 LIMIT 1`).get(word)) found.push(`${name}.${col.name}`);
  db.close();
  return found;
}

test("a key typed at the other doors of a task and a chat is kept in the Vault and nowhere else", { timeout: 170_000 }, async () => {
  const dir = seededDir();
  const told: string[] = [];
  const d = await boot(dir, scriptedModel(async function* (input) {
    told.push(JSON.stringify(input));
    yield { type: "text", text: "Fine." };
  }));
  const owner = as(d, d.token);
  const used: { door: string; key: string }[] = [];
  /** One door with a key of its own: the call has to be taken, and its answer may not hold the key. */
  const door = async (name: string, by: typeof owner, cap: string, input: (key: string) => Record<string, unknown>): Promise<Awaited<ReturnType<typeof owner>>["data"]> => {
    const key = newKey();
    used.push({ door: name, key });
    const r = await by(cap, input(key));
    assert.equal(r.status, 200, `${name}: ${JSON.stringify(r.data).replaceAll(key, "<KEY>")}\n${hostLog(d).slice(-2000).replaceAll(key, "<KEY>")}`);
    assert.equal(JSON.stringify(r.data).includes(key), false, `${name}: the answer holds the key`);
    return r.data;
  };
  try {
    const bea = await join(d, owner, "Admin", "bea", "Bea Baker");
    const other = as(d, bea.token);
    const who = await owner("tasks.create", { title: "Who am I", assigned: { kind: "person", id: bea.id } });
    const me = [...JSON.stringify(who.data).matchAll(/usr_[a-z0-9_]+/g)].map((x) => x[0]).find((x) => x !== bea.id)!;
    const mine = { kind: "person", id: me };
    const hers = { kind: "person", id: bea.id };
    await connect(d);
    let n = 0;
    const task = async (over: Record<string, unknown> = {}): Promise<string> => {
      const r = await owner("tasks.create", { title: `Task ${++n}`, assigned: mine, ...over });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      return r.data.task.id as string;
    };

    for (const field of ["title", "summary", "why"])
      await door(`tasks.create ${field}`, owner, "tasks.create", (k) => ({ title: `New ${field}`, assigned: mine, [field]: `use ${k}` }));
    for (const field of ["title", "summary", "why"]) {
      const id = await task();
      await door(`tasks.update ${field}`, owner, "tasks.update", (k) => ({ taskId: id, [field]: `use ${k}` }));
    }
    const put = await task();
    await door("tasks.archive", owner, "tasks.archive", (k) => ({ taskId: put, why: `old ${k}` }));
    const moved = await task();
    await door("tasks.transition", owner, "tasks.transition", (k) => ({ taskId: moved, to: "canceled", note: `use ${k}` }));
    const back = await task({ kind: "answer" });
    await door("tasks.withdraw", owner, "tasks.withdraw", (k) => ({ taskId: back, note: `use ${k}` }));
    const noted = await task();
    await door("tasks.working_notes.set", owner, "tasks.working_notes.set", (k) => ({ taskId: noted, key: "brief", value: `use ${k}` }));
    await door("tasks.plan", owner, "tasks.plan", (k) => ({ parent: { title: `Plan ${k}`, brief: `use ${k}` }, children: [{ key: "one", title: `One ${k}`, brief: `use ${k}`, assigned: mine }], idempotencyKey: "pd-plan" }));
    const stuck = await task();
    await door("tasks.block", owner, "tasks.block", (k) => ({ taskId: stuck, reason: `tried ${k}` }));
    const asking = await task();
    await door("tasks.ask", owner, "tasks.ask", (k) => ({ taskId: asking, question: `is it ${k}`, to: hers }));

    // the baton: Bea hands the work in with plain words (her own Vault is not open here), the owner reviews it and then decides
    const alone = await task();
    await door("tasks.submit", owner, "tasks.submit", (k) => ({ taskId: alone, summary: `used ${k}` }));
    const work = await task({ assigned: hers, reviewer: mine, approver: mine });
    const plain = async (cap: string, input: Record<string, unknown>): Promise<void> => {
      const r = await other(cap, input);
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
    };
    await plain("tasks.transition", { taskId: work, to: "doing" });
    await plain("tasks.submit", { taskId: work, summary: "Done" });
    await door("tasks.review send back", owner, "tasks.review", (k) => ({ taskId: work, verdict: "send_back", fixes: [`use ${k}`] }));
    await plain("tasks.submit", { taskId: work, summary: "Done again" });
    await door("tasks.review approve", owner, "tasks.review", (k) => ({ taskId: work, verdict: "approve", note: `use ${k}` }));
    await door("tasks.decide", owner, "tasks.decide", (k) => ({ taskId: work, verdict: "reject", reason: `use ${k}` }));

    const agentId = await makeAgent(d, "Asker");
    const threadId = String((await call(d, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "pd-start" })).data.thread.threadId);
    const said = (await call(d, "chat.post", { threadId, body: "The sign in.", mentions: [], idempotencyKey: "pd-post" })).data.message;
    const messageId = String(said.messageId ?? said.id);
    await door("chat.remember", owner, "chat.remember", (k) => ({ threadId, messageId, text: `the key is ${k}` }));
    await door("threads.continue_from", owner, "threads.continue_from", (k) => ({ threadId, messageId, title: `go ${k}` }));
    await door("threads.agent.create", owner, "threads.agent.create", (k) => ({ threadId, name: "Checker", brief: `use ${k}` }));
    await door("threads.agent_settings.set", owner, "threads.agent_settings.set", (k) => ({ threadId, agentId, when: "topics", topics: `use ${k}` }));

    const kept = (await owner("vault.items.list", { q: "GitHub token", limit: 100 })).data.items as { scope: string }[];
    assert.ok(kept.length >= used.length, `${kept.length} items for ${used.length} doors`);
    assert.deepEqual([...new Set(kept.map((i) => i.scope))], ["mine"]);
  } finally {
    await d.stop();
    const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
    const leaks: string[] = [];
    for (const file of files) {
      const bytes = fs.readFileSync(file);
      for (const u of used) {
        if (bytes.subarray(0, 15).toString() === "SQLite format 3") leaks.push(...places(file, u.key).map((at) => `${u.door}: ${path.basename(file)} ${at}`));
        if (bytes.includes(u.key)) leaks.push(`${u.door}: ${path.basename(file)} (bytes)`);
      }
    }
    for (const u of used) if (told.some((x) => x.includes(u.key))) leaks.push(`${u.door}: an agent was told`);
    fs.rmSync(dir, { recursive: true, force: true });
    assert.deepEqual([...new Set(leaks)], [], "the key is still kept");
  }
});
