// On a booted server: a thread that is older than the project's lead is answered by that lead once somebody picks one, and a thread for chosen people lets no agent in by itself (2.0).
import test from "node:test";
import assert from "node:assert/strict";
import { hostLog, newAgent, waitFor } from "./memory-live-kit.ts";
import { ok, world } from "./vault-turn-asker-kit.ts";

test("the lead picked today answers in the thread from yesterday, once, and stays out of a thread for chosen people", async () => {
  const w = await world();
  const d = w.d;
  try {
    const { projectId } = await ok(d, "projects.create", { type: "project", title: "New website" });
    const main = await waitFor(
      async () => ((await ok(d, "threads.list_with_state", { projectId, state: "all" })).threads[0]?.threadId ?? null) as string | null,
    );
    const { message } = await ok(d, "chat.post", { threadId: main, body: "We need a contact form" });
    const messageId = String(message.id ?? message.messageId);
    const old = String((await ok(d, "threads.continue_from", { threadId: main, messageId, title: "Contact form" })).thread.threadId);
    const few = String((await ok(d, "threads.continue_from", { threadId: main, messageId, title: "Pay", reach: "people" })).thread.threadId);
    const agents = async (threadId: string) =>
      ((await ok(d, "threads.get", { threadId })).thread.agents as Array<{ agentId: string; mode: string }>).map((a) => [a.agentId, a.mode]);
    const turns = (threadId: string) => d.db!.all("SELECT agent_id FROM engine_turns WHERE thread_id = ?", threadId) as Array<{ agent_id: string }>;
    const seen = () => JSON.stringify([d.db!.all("SELECT agent_id, thread_id, state, error FROM engine_turns"), hostLog(d)]).slice(0, 4000);

    await ok(d, "chat.post", { threadId: old, body: "Anybody here?" });
    assert.deepEqual(await agents(old), [], "nobody leads the project yet");
    const nia = await newAgent(d, "Nia");
    await ok(d, "projects.members.set", { projectId, principal: nia.id, role: "lead" });

    await ok(d, "chat.post", { threadId: few, body: "Only us here" });
    await ok(d, "chat.post", { threadId: old, body: "Anybody here now?" });
    await waitFor(async () => turns(old).length > 0 || null, 40_000, seen);
    assert.deepEqual(turns(old).map((t) => t.agent_id), [nia.id], "answered once, by the lead");
    assert.deepEqual(await agents(old), [[nia.id, "lead"]]);
    assert.deepEqual(await agents(few), []);
    assert.equal(turns(few).length, 0);
  } finally {
    await w.stop();
  }
});
