// "Not now" on an agent's question: it leaves your Needs you list, the question stays open in the chat, and the agent is told nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, clock, connect, seededDir } from "./memory-live-kit.ts";
import { okAs, PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const owner = "usr_olivia";
const engine = (async () => ({ warm: true, async *send() { yield { type: "text", text: "Fine." }; yield { type: "done" }; }, sendToolResult() {}, inject() {}, async cancel() {}, async close() {} })) as never;
const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  if (id.startsWith("agt_")) {
    const [agent, actingFor] = id.split("+");
    return { space: "spc_core", principal: { kind: "agent", id: agent }, actingFor, device: "mac" };
  }
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : owner }, device: "mac" };
};
const settle = async (d: Daemon): Promise<void> => {
  for (let k = 0; k < 8; k++) {
    clock.t += 1000;
    await d.hooks?.pump?.();
    await new Promise((r) => setTimeout(r, 50));
  }
};

test("a question put away stays open in its chat and can still be answered there", { timeout: 300_000 }, async () => {
  const d = await boot(seededDir(), engine, undefined, { providerFetch, session } as never);
  try {
    await connect(d);
    const ears = (await okAs(d, owner, "agents.create", { name: "Ears", role: "Listens", sharing: "everyone", idempotencyKey: "nn1" })).agent.agentId as string;
    const threadId = (await okAs(d, owner, "chat.start", { kind: "chat", agentIds: [ears], idempotencyKey: "nn2" })).thread.threadId as string;
    await okAs(d, `${ears}+${owner}`, "chat.question.ask", { threadId, prompt: "Raise the price?", mode: "single", options: [{ key: "a", label: "Yes" }, { key: "b", label: "No" }] });
    await settle(d);
    const task = () => d.db!.all("SELECT id, state FROM tasks_core WHERE title LIKE ?", "%Raise the price%")[0] as { id: string; state: string };
    const block = () => d.db!.all("SELECT id, state FROM chat_block WHERE thread = ?", threadId)[0] as { id: string; state: string };
    const said = async () => JSON.stringify(await okAs(d, owner, "chat.messages.list", { threadId, limit: 50 }));
    const read = await okAs(d, owner, "tasks.get", { taskId: task().id });
    assert.ok(read.task.actions.some((a: { key: string }) => a.key === "dismiss"), `the question offers Not now: ${JSON.stringify(read.task.actions)}`);

    await okAs(d, owner, "tasks.act", { taskId: task().id, action: "dismiss", note: "Not now", idempotencyKey: "nn3" });
    await settle(d);
    assert.equal(task().state, "canceled", "it is off the list");
    assert.equal(block().state, "waiting", "the question is still open in the chat");
    assert.doesNotMatch(await said(), /Not now|Answered:/, "nothing was said to the agent");

    await okAs(d, owner, "chat.answer_block", { threadId, blockId: block().id, answer: "a" });
    await settle(d);
    assert.equal(block().state, "done");
    assert.match(await said(), /Answered: Yes \(a\)/);

    // a question with no single choice to press is put away the same way
    for (const [mode, prompt] of [["multi", "Which days?"], ["free", "Which court?"]] as const) {
      await okAs(d, `${ears}+${owner}`, "chat.question.ask", { threadId, prompt, mode, ...(mode === "multi" ? { options: [{ key: "a", label: "Mon" }, { key: "b", label: "Tue" }] } : {}) });
      await settle(d);
      const t = () => d.db!.all("SELECT id, state FROM tasks_core WHERE title LIKE ?", `%${prompt.slice(0, -1)}%`)[0] as { id: string; state: string };
      await okAs(d, owner, "tasks.act", { taskId: t().id, action: "dismiss", note: "Not now", idempotencyKey: `nn-${mode}` });
      await settle(d);
      assert.equal(t().state, "canceled", `${mode} is off the list`);
    }
  } finally {
    await d.stop();
  }
});
