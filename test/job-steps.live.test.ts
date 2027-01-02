// On a booted server: a person has one job done and says "keep this". The agent finds job_steps, its first call works with no inputs, and what it reads is enough to save a skill at once.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, hostLog, makeAgent, scriptedModel, seededDir, waitFor } from "./support/live.ts";
import type { RunTool } from "./support/live.ts";
import type { TurnInput } from "../agent/src/turn-engine/types.ts";

test("keep this after one job: the agent reads the finished steps and saves a skill from them", async () => {
  const seen: Record<string, { ok: boolean; content: unknown }> = {};
  let found = "";
  const model = scriptedModel(async function* (input: TurnInput, run: RunTool) {
    const body = String((input as { trigger?: { body?: string } }).trigger?.body ?? "");
    if (/follow up/.test(body)) {
      yield* run("tool_search", { query: "tasks create" });
      seen["task"] = yield* run("tasks_create", { title: "Follow up with Kim" });
    } else if (/keep this/i.test(body)) {
      found = JSON.stringify((yield* run("tool_search", { query: "keep this as a skill" })).content);
      seen["steps"] = yield* run("job_steps", {});
      seen["saved"] = yield* run("skill_save", { text: "---\nname: follow-up\ndescription: Make a follow-up task for a contact\n---\n1. tasks_create with the title \"Follow up with <name>\".\n" });
    }
    yield { type: "text", text: "Done." };
  });
  const d = await boot(seededDir(), model);
  let n = 0;
  const ok = async (cap: string, input: Record<string, unknown>): Promise<Record<string, never>> => {
    const r = await call(d, cap, { idempotencyKey: `js-${++n}`, ...input });
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
    return r.data as Record<string, never>;
  };
  try {
    await connect(d);
    const agent = await makeAgent(d, "Closer");
    const threadId = ((await ok("chat.start", { kind: "chat", agentIds: [agent] })) as unknown as { thread: { threadId: string } }).thread.threadId;
    await ok("threads.set_mode", { threadId, mode: "auto" });
    const ask = async (body: string, key: string): Promise<void> => {
      await ok("chat.post", { threadId, body, mentions: [{ kind: "agent", id: agent }] });
      await waitFor(async () => (seen[key] ? true : null), 30_000, () => `${JSON.stringify(seen)}\n${hostLog(d).slice(-3000)}`);
    };
    await ask("Make the follow up task for Kim", "task");
    assert.ok(seen["task"]!.ok, JSON.stringify(seen["task"]));
    await ask("Keep this", "saved");
    assert.match(found, /job_steps/);
    assert.ok(seen["steps"]!.ok, JSON.stringify(seen["steps"]));
    const out = JSON.stringify(seen["steps"]!.content);
    assert.match(out, /tasks_create/);
    assert.match(out, /Follow up with Kim/);
    assert.match(out, /Make the follow up task for Kim/);
    assert.ok(seen["saved"]!.ok, JSON.stringify(seen["saved"]));
  } finally {
    await d.stop();
  }
});
