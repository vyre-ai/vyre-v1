// On a real server: a colleague asks memory to learn from their own chat and names the owner's AI account. The owner's learning must not notice: nothing is written about the account, and it is not paused.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { boot, call, connect, seededDir } from "./memory-live-kit.ts";
import { as, join } from "./support/people.ts";

const accountsKept = (dir: string): unknown[] => {
  const db = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
  try {
    const there = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'memory_learn_accounts'").all().length > 0;
    return there ? db.prepare("SELECT * FROM memory_learn_accounts").all() : [];
  } finally {
    db.close();
  }
};

test("a colleague who names the owner's AI account can not pause its learning", { timeout: 120_000 }, async (t) => {
  const dir = seededDir();
  const d = await boot(dir);
  t.after(async () => {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await connect(d);
  const owners = (await call(d, "engine.accounts.list", {})).data.accounts as { ref: string; driver: string; mine: boolean }[];
  const theirs = owners.find((a) => a.mine)!;
  assert.ok(theirs, JSON.stringify(owners));

  const omar = as(d, (await join(d, as(d, d.token), "Member", "omar", "Omar Reyes")).token);
  const made = await omar("agents.create", { name: "Otto", role: "You take notes." });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const agentId = made.data.agent.agentId as string;
  const chat = await omar("chat.start", { kind: "chat", agentIds: [agentId] });
  assert.equal(chat.status, 200, JSON.stringify(chat.data));
  const threadId = chat.data.thread.threadId as string;
  assert.equal((await omar("chat.post", { threadId, body: "I prefer invoices in euros." })).status, 200);

  for (const ref of [theirs.ref, "#Nobody_Has_This"]) {
    const asked = await omar("memory.capture", { threadId, reason: "turn", agentId, account: { ref, driver: theirs.driver } });
    assert.equal(asked.status, 200, JSON.stringify(asked.data));
    assert.notEqual(asked.data.via, "model");
  }
  assert.deepEqual(accountsKept(dir), [], "nothing is written down about an account that is not Omar's");
});
