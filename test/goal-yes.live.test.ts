// On a running Vyre, in an "Ask first" chat: an agent asks to start a goal it drafted, and the owner's yes starts it. A question about a goal that changed is taken back, and a yes covers one goal only.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { chat, holds, ok, turn } from "./support/turn-kit.ts";
import type { Hold } from "./support/turn-kit.ts";

interface Goal {
  id: string;
  title: string;
  status: string;
}

test("the owner's yes starts the goal the question showed, and only that one", { timeout: 300_000 }, async () => {
  const d = await boot(seededDir(), undefined, undefined, { now: () => Date.now() });
  try {
    await connect(d);
    const agent = await newAgent(d, "Writer");
    const room = await chat(d, agent.id, "ask");
    const pump = async (): Promise<void> => void (await d.hooks?.pump?.());
    const press = (h: Hold) => call(d, "tasks.act", { taskId: h.taskId, action: "approve", idempotencyKey: `yes-${h.taskId}-${Math.random()}` });
    const ask = async (tool: string, input: Record<string, unknown>): Promise<Hold> => {
      const r = await turn(d, room, agent.id, tool, input);
      assert.ok(typeof r !== "string", `${tool} waits for a yes: ${JSON.stringify(r).slice(0, 300)}`);
      return r;
    };
    const status = async (goalId: string): Promise<string> => (await ok<{ goal: Goal }>(d, "goals.get", { goalId })).goal.status;
    const draft = async (title: string, key: string): Promise<string> => {
      const input = {
        title,
        deadline: Date.now() + 4 * 86_400_000,
        leadAgentId: agent.id,
        finish: { kind: "checklist", line: "Sent", items: [{ id: "a", text: "Mail sent" }] },
        idempotencyKey: key,
      };
      const made = await turn(d, room, agent.id, "goals_create", input);
      if (typeof made !== "string") assert.equal((await press(made)).status, 200);
      return waitFor(async () => {
        await pump();
        return (await ok<{ goals: Goal[] }>(d, "goals.list", { scope: "all" })).goals.find((g) => g.title === title)?.id ?? null;
      });
    };

    const first = await draft("Win the lab", "g1");
    const second = await draft("Buy lunch", "g2");
    assert.equal(await status(first), "draft");

    const old = await ask("goals_confirm", { goalId: first, idempotencyKey: "c1" });
    const card = JSON.stringify(await ok(d, "tasks.get", { taskId: old.taskId }));
    assert.match(card, /"shown":\{[^}]*Win the lab/, "the question carries the goal as it is");
    await ok(d, "goals.update", { goalId: first, title: "Win the big lab" });
    // pressed at once, before Vyre took the question back, or after it: either way nothing starts
    assert.notEqual((await press(old)).status, 200, "a yes to the goal as it was");
    assert.equal(await status(first), "draft");
    await waitFor(async () => {
      await pump();
      return (await holds(d)).some((h) => h.taskId === old.taskId) ? null : true;
    });

    const again = await ask("goals_confirm", { goalId: first, idempotencyKey: "c2" });
    const yes = await press(again);
    assert.equal(yes.status, 200, JSON.stringify(yes.data).slice(0, 400));
    assert.notEqual(await status(first), "draft", "the owner's yes started it");
    assert.equal(await status(second), "draft", "the other goal did not start");
    assert.notEqual((await press(again)).status, 200, "the same yes a second time");

    const other = await ask("goals_confirm", { goalId: second, idempotencyKey: "c3" });
    assert.equal(await status(second), "draft", "a second goal is a new question");
    assert.notEqual(other.taskId, again.taskId);
  } finally {
    await d.stop();
  }
});
