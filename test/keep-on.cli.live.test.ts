// On a booted server with the stand-in Claude Code: while a step is open, an unanswered question is waited for, and Stop on the line of background helpers keeps the agent stopped.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { boot, call, connect, hostLog, makeAgent, seededDir, waitFor } from "./support/live.ts";

const FAKE_CLI = fileURLToPath(new URL("../host/tests/fixtures/fake-cli-driver/fake-cli.mjs", import.meta.url));
// helpers that outlast the test, however slow the machine is. Their turn is held 8 s before it ends: without that it can end unseen on a busy machine.
const cli = { command: { claude: ["/usr/bin/env", "FAKE_BG_MS=90000,90000,90000", "FAKE_BG_HOLD_MS=8000", process.execPath, FAKE_CLI, "claude"] }, programRead: [path.dirname(FAKE_CLI)] };

async function world(name: string, body: (threadId: string) => string) {
  const dir = seededDir();
  const d = await boot(dir, null, { engineCli: cli });
  await connect(d);
  const agentId = await makeAgent(d, name);
  const threadId = (await call(d, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "zn-start" })).data.thread.threadId as string;
  await call(d, "threads.set_mode", { threadId, mode: "auto", idempotencyKey: "zn-auto" });
  await call(d, "chat.post", { threadId, body: body(threadId), mentions: [{ kind: "agent", id: agentId }], idempotencyKey: "zn-post" });
  const q = (sql: string): Record<string, unknown>[] => d.db!.all(sql, threadId) as Record<string, unknown>[];
  const busy = () => q("SELECT 1 FROM engine_thread_queue WHERE thread_id = ? AND state IN (\x27queued\x27, \x27running\x27, \x27stopping\x27)").length;
  const why = () => JSON.stringify({ rows: q("SELECT qseq, state, about FROM engine_thread_queue WHERE thread_id = ?"), keep: q("SELECT * FROM engine_keep WHERE thread_id = ?") }) + hostLog(d).slice(-2500);
  await waitFor(async () => (await d.hooks?.pump?.(), q("SELECT 1 FROM engine_thread_queue WHERE thread_id = ? AND state = \x27running\x27").length > 0 ? true : null), 75_000, why);
  // the list as steps_keep writes it, in the middle of the turn
  const row = q("SELECT qseq FROM engine_thread_queue WHERE thread_id = ? AND state = \x27running\x27")[0]!;
  const person = String(q("SELECT author_id AS a FROM engine_messages WHERE thread_id = ? AND author_kind = \x27person\x27")[0]!["a"]);
  (d.db as unknown as { run: (s: string, ...a: unknown[]) => unknown }).run(
    "INSERT INTO engine_keep (thread_id, agent_id, person, steps, qseq, at, told_base) VALUES (?, ?, ?, ?, ?, ?, NULL)",
    threadId, agentId, person, JSON.stringify([{ text: "Send the offer", state: "open" }]), Number(row["qseq"]), Date.now(),
  );
  const goon = () => q("SELECT 1 FROM engine_thread_queue WHERE thread_id = ? AND about LIKE \x27goon:%\x27").length;
  const look = async (n: number) => {
    for (let i = 0; i < n; i++) {
      await d.hooks!.pump();
      await d.hooks!.runPeriodic("engine.keep_on");
    }
    await waitFor(async () => {
      await d.hooks!.pump();
      return q("SELECT 1 FROM engine_thread_queue WHERE thread_id = ? AND state IN ('queued', 'running', 'stopping')").length === 0 ? true : null;
    }, 30_000, why);
  };
  return { d, threadId, busy, goon, look, q, why, end: async () => { await d.stop(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test("an open question, then reads in the same answer: the agent waits for the person", { timeout: 200_000 }, async () => {
  const w = await world("Asker", (threadId) => `askhold 8000 ${JSON.stringify({ threadId, prompt: "Which price shall I send?", mode: "single", options: [{ key: "a", label: "The low one" }, { key: "b", label: "The high one" }] })}`);
  try {
    await waitFor(async () => (w.busy() === 0 ? true : null), 80_000, w.why);
    const msgs = (await call(w.d, "chat.messages.list", { threadId: w.threadId })).data.messages as Array<{ blocks?: Array<{ type: string; state?: string }> }>;
    const qs = msgs.flatMap((m) => m.blocks ?? []).filter((b) => b.type === "question").map((b) => b.state);
    assert.equal(qs.length, 1, "the question is in the chat");
    assert.notEqual(qs[0], "done", "nobody answered it");
    await w.look(5);
    assert.equal(w.goon(), 0, `started again with the question open (${qs[0]}) ${w.why()}`);
  } finally {
    await w.end();
  }
});

for (const press of ["engine.helpers.stop_all", "engine.stop"] as const)
  test(`${press} while helpers work in the background: the agent is not started again`, { timeout: 200_000 }, async () => {
    const w = await world("Sender", () => "bgsubagents");
    try {
      await waitFor(async () => (w.busy() === 0 ? true : null), 80_000, w.why);
      await w.look(1);
      assert.equal(w.goon(), 0, "waits for the helpers");
      const r = await call(w.d, press, { threadId: w.threadId, idempotencyKey: "zn-stop" });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      if (press === "engine.helpers.stop_all") assert.ok(Number((r.data as { stopped: number }).stopped) > 0, JSON.stringify(r.data));
      await w.look(5);
      assert.equal(w.goon(), 0, `started again after ${press} ${w.why()}`);
    } finally {
      await w.end();
    }
  });
