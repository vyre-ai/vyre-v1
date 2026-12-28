// An agent asks for a key and the person types it on the card of Needs you, on a real server: the agent gets its name in the Vault, and no file of the company holds the key.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { boot, call, connect, hostLog, makeAgent, scriptedModel, seededDir, waitFor } from "./support/live.ts";
import { makeUse } from "./support/bench.ts";

const KEY = ["ghp", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("_");

test("a key typed on the card of a question is kept in the Vault, and the agent gets its name", { timeout: 180_000 }, async () => {
  const dir = seededDir();
  const told: string[] = [];
  let asked = false;
  const d = await boot(dir, scriptedModel(async function* (input, run) {
    told.push(JSON.stringify(input));
    if (!asked) {
      asked = true;
      const use = makeUse(run, { calls: 0, log: [] });
      told.push(JSON.stringify(yield* use("ask_question", { threadId: input.threadId, prompt: "Which key?", mode: "free" })) ?? "");
    }
    yield { type: "text", text: "Thank you." };
  }));
  try {
    await connect(d);
    const agentId = await makeAgent(d, "Asker");
    const threadId = String((await call(d, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "pa-start" })).data.thread.threadId);
    await call(d, "chat.post", { threadId, body: "Ask me.", mentions: [{ kind: "agent", id: agentId }], idempotencyKey: "pa-post" });
    const taskId = await waitFor(async () => {
      const items = (await call(d, "tasks.needs_you", {})).data.items as { task?: { id: string; kind: string } }[];
      return items.find((i) => i.task?.kind === "answer")?.task?.id ?? null;
    }, 40_000, () => hostLog(d));
    const r = await call(d, "tasks.act", { taskId, action: "answer", note: `it is ${KEY}`, idempotencyKey: "pa-act" });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const { items } = (await call(d, "vault.items.list", { q: "GitHub token" })).data as { items: { handle: string; scope: string }[] };
    assert.deepEqual(items.map((i) => i.scope), ["mine"]);
    await waitFor(async () => (told.some((x) => x.includes(`it is ${items[0]!.handle}`)) ? true : null), 40_000, () => `the agent never got the name: ${told.join("\n").slice(0, 3000)}`);
    assert.equal(told.join().includes(KEY), false, "the agent was told the key");
    const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && fs.readFileSync(path.join(f.parentPath, f.name)).includes(KEY));
    assert.deepEqual(files.map((f) => f.name), [], "a file of the company holds the key");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
