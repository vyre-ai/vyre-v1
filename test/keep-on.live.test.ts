// On a booted server: an agent ends its answer while a step of what was asked is still open. It goes on by itself until the list is done, a stopped server goes on once when it is back, and Stop ends it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, hostLog, makeAgent, scriptedModel, seededDir, waitFor } from "./support/live.ts";
import type { RunTool } from "./support/live.ts";
import type { TurnInput } from "../agent/src/turn-engine/types.ts";

interface Turn {
  threadId: string;
  body: string;
  notice: string;
  asker: string;
}

test("an agent goes on by itself while a step is open, once after a restart, and not after Stop", async () => {
  const dir = seededDir();
  const turns: Turn[] = [];
  const of = (threadId: string): Turn[] => turns.filter((t) => t.threadId === threadId);
  const model = scriptedModel(async function* (input: TurnInput, run: RunTool) {
    const body = String((input as { trigger?: { body?: string } }).trigger?.body ?? "");
    turns.push({ threadId: input.threadId, body, notice: input.notice ?? "", asker: String(input.asker ?? "") });
    const n = of(input.threadId).length;
    const rounds = Number(/rounds (\d+)/.exec(of(input.threadId)[0]!.body)?.[1] ?? 0);
    if (rounds > 0) {
      yield* run("tool_search", { query: "steps_keep" });
      yield* run("steps_keep", {
        threadId: input.threadId,
        steps: [{ text: "Send the offer", state: n < rounds ? "open" : "done" }],
      });
    }
    yield { type: "text", text: `Round ${n}.` };
  });
  let d = await boot(dir, model);
  let n = 0;
  const ok = async (cap: string, input: Record<string, unknown>): Promise<Record<string, never>> => {
    const r = await call(d, cap, { idempotencyKey: `ko-${++n}`, ...input });
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
    return r.data as Record<string, never>;
  };
  const look = async (): Promise<void> => {
    await d.hooks!.pump();
    await d.hooks!.runPeriodic("engine.keep_on");
  };
  const why = (): string => `${JSON.stringify(turns)}\n${hostLog(d).slice(-3000)}`;
  const until = (threadId: string, count: number): Promise<true> =>
    waitFor(async () => (of(threadId).length >= count ? true : null), 20_000, why);
  const settled = async (): Promise<void> => {
    for (let quiet = 0; quiet < 3; ) {
      await look();
      const busy = d.db!.all("SELECT 1 FROM engine_thread_queue WHERE state IN ('queued', 'running', 'stopping')").length;
      quiet = busy === 0 ? quiet + 1 : 0;
      if (busy > 0) await waitFor(async () => (d.db!.all("SELECT 1 FROM engine_thread_queue WHERE state IN ('queued', 'running', 'stopping')").length === 0 ? true : null), 20_000, why);
    }
  };
  const chat = async (agent: string): Promise<string> => {
    const threadId = ((await ok("chat.start", { kind: "chat", agentIds: [agent] })) as unknown as { thread: { threadId: string } }).thread.threadId;
    await ok("threads.set_mode", { threadId, mode: "auto" });
    return threadId;
  };
  const ask = (threadId: string, id: string, body: string): Promise<unknown> =>
    ok("chat.post", { threadId, body, mentions: [{ kind: "agent", id }] });
  try {
    await connect(d);
    const agent = await makeAgent(d, "Closer");

    const plain = await chat(agent);
    await ask(plain, agent, "Hello");
    await until(plain, 1);

    const done = await chat(agent);
    await ask(done, agent, "Write the offer and send it, rounds 2");
    await until(done, 2);
    await settled();
    assert.equal(of(done).length, 2, why());
    assert.equal(of(plain).length, 1, "no list, nothing goes on");
    assert.match(of(done)[1]!.notice, /still open: "Send the offer"/);
    assert.equal(of(done)[1]!.asker, "usr_olivia");

    // it brings nothing new: two more rounds, one line, and quiet, also in the server's next life
    const stuck = await chat(agent);
    await ask(stuck, agent, "Send it, rounds 99");
    await until(stuck, 3);
    await settled();
    const lines = (): number =>
      d.db!.all("SELECT 1 FROM chat_message WHERE thread = ? AND blocks LIKE '%Stopped before this was done%'", stuck).length;
    assert.equal(of(stuck).length, 3, why());
    assert.equal(lines(), 1, "one line names the step");
    await d.stop();
    d = await boot(dir, model);
    await settled();
    assert.equal(of(stuck).length, 3, "a restart starts nothing again");
    assert.equal(lines(), 1);

    // Stop: the list is gone
    await ask(stuck, agent, "Go on");
    await until(stuck, 4);
    await ok("engine.stop", { threadId: stuck });
    await settled();
    const after = of(stuck).length;
    assert.equal(d.db!.all("SELECT 1 FROM engine_keep WHERE thread_id = ?", stuck).length, 0);
    await settled();
    assert.equal(of(stuck).length, after);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
