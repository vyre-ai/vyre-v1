// An agent that asked a question and was answered does not read as working for ever: not when it is answered in the same run, and not when the server restarted in between. On a booted server; the
// restart is a real stop and start on the same data. Nor one an older server left that way.
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import test from "node:test";
import { boot, call, connect, hostLog, makeAgent, scriptedModel, seededDir, waitFor } from "./support/live.ts";
import type { RunTool } from "./support/live.ts";
import { makeUse } from "./support/bench.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

/** It asks once, and thanks for whatever comes after that: what it reads holds the first message again, so the words can not tell the turns apart. */
const model = (asked: { yet: boolean }) =>
  scriptedModel(async function* (input: { threadId: string }, run: RunTool) {
    if (!asked.yet) {
      asked.yet = true;
      const use = makeUse(run, { calls: 0, log: [] });
      yield* use("ask_question", { threadId: input.threadId, prompt: "Which one?", mode: "single", options: [{ key: "a", label: "Yes" }, { key: "b", label: "No" }] });
      return;
    }
    yield { type: "text", text: "Thank you." };
  });

const status = async (d: Daemon, agentId: string): Promise<string> => {
  const got = await call(d, "agents.get", { agentId });
  return String(got.data?.agent?.status);
};
const question = async (d: Daemon, threadId: string): Promise<string | null> => {
  const { messages } = (await call(d, "chat.messages.list", { threadId })).data as { messages: { blocks?: { type: string; blockId?: string; id?: string }[] }[] };
  const b = messages.flatMap((m) => m.blocks ?? []).find((x) => x.type === "question");
  return b ? (b.blockId ?? b.id ?? null) : null;
};

for (const restart of [false, true])
  test(`an agent whose question was answered ${restart ? "after a restart" : "straight away"} stops reading as working`, { timeout: 180_000 }, async () => {
    const dir = seededDir();
    const asked = { yet: false };
    let d = await boot(dir, model(asked));
    try {
      await connect(d);
      const agentId = await makeAgent(d, "Asker");
      const started = await call(d, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "qa-start" });
      const threadId = String(started.data.thread.threadId);
      await call(d, "threads.set_mode", { threadId, mode: "auto", idempotencyKey: "qa-auto" });
      await call(d, "chat.post", { threadId, body: "Ask me.", mentions: [{ kind: "agent", id: agentId }], idempotencyKey: "qa-post" });
      const blockId = await waitFor(() => question(d, threadId));
      const file = path.join(dir, "modules.db");
      await waitFor(async () => (rowsOf(file, threadId).includes("waiting") ? true : null), 20_000, () => `never parked: ${rowsOf(file, threadId)}`);
      if (restart) {
        await d.stop();
        d = await boot(dir, model(asked));
      }
      const r = await call(d, "chat.answer_block", { threadId, blockId, answer: { keys: ["a"] }, idempotencyKey: "qa-answer" });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      await waitFor(
        async () => {
          const { messages } = (await call(d, "chat.messages.list", { threadId })).data as { messages: { body?: string }[] };
          return messages.some((m) => m.body === "Thank you.") ? true : null;
        },
        40_000,
        () => hostLog(d),
      );
      await waitFor(
        async () => ((await status(d, agentId)) !== "working" ? true : null),
        40_000,
        () => `still working; its turns are ${rowsOf(file, threadId)}`,
      );
      await waitFor(async () => (rowsOf(file, threadId).every((s) => s === "completed") ? true : null), 40_000, () => `turns: ${rowsOf(file, threadId)}`);
    } finally {
      await d.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

test("an agent an older server left as working, with no turn open, comes to rest by itself", { timeout: 180_000 }, async () => {
  const dir = seededDir();
  let d = await boot(dir, model({ yet: true }));
  try {
    await connect(d);
    const agentId = await makeAgent(d, "Stuck");
    const file = path.join(dir, "modules.db");
    await d.stop();
    const db = new DatabaseSync(file);
    const name = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%agents_agent'").get() as { name: string }).name;
    db.prepare(`UPDATE "${name}" SET working = 1 WHERE id = ?`).run(agentId);
    db.close();
    d = await boot(dir, model({ yet: true }));
    assert.equal(await status(d, agentId), "working");
    await waitFor(async () => ((await status(d, agentId)) !== "working" ? true : null), 60_000, () => hostLog(d));
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function rowsOf(file: string, threadId: string): string[] {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return (db.prepare("SELECT state FROM engine_turns WHERE thread_id = ? ORDER BY started_at").all(threadId) as { state: string }[]).map((r) => r.state);
  } finally {
    db.close();
  }
}
