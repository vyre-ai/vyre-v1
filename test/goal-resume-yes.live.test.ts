// On a running Vyre: an agent asks to start a paused goal again. The owner's card names what the goal may do, and one Allow starts it. A paused goal that was allowed nothing starts without a question.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { boot, call, connect, newAgent, seededDir } from "./memory-live-kit.ts";
import { chat, holds, ok, turn } from "./support/turn-kit.ts";

test("one Allow on the card starts the paused goal again", { timeout: 110_000 }, async () => {
  const dir = seededDir();
  const d = await boot(dir, undefined, undefined, { now: () => Date.now() });
  try {
    await connect(d);
    const agent = await newAgent(d, "Writer");
    const room = await chat(d, agent.id, "auto");
    const status = async (goalId: string): Promise<string> => (await ok<{ goal: { status: string } }>(d, "goals.get", { goalId })).goal.status;
    /** What the goal may do right now, as the Gate keeps it. */
    const mayNow = (goalId: string): string[] => {
      const db = new DatabaseSync(`${dir}/modules.db`, { readOnly: true });
      try {
        return db.prepare("SELECT act, target FROM gate_grants WHERE kind = 'goal' AND subject_id = ?").all(goalId).map((g) => `${g["act"]} ${g["target"]}`);
      } finally {
        db.close();
      }
    };
    const paused = async (title: string, permissions: object[]): Promise<string> => {
      const { goal } = await ok<{ goal: { id: string; status: string } }>(d, "goals.create", {
        title,
        deadline: Date.now() + 4 * 86_400_000,
        leadAgentId: agent.id,
        finish: { kind: "checklist", line: "Sent", items: [{ id: "a", text: "Mail sent" }] },
        permissions,
      });
      if (goal.status === "draft") await ok(d, "goals.confirm", { goalId: goal.id });
      await ok(d, "goals.pause", { goalId: goal.id });
      assert.equal(await status(goal.id), "paused");
      return goal.id;
    };
    const plain = await paused("Buy lunch", []);
    const strong = await paused("Win the lab", [{ act: "send", target: "*", label: "Weekly letter" }]);

    const free = await turn(d, room, agent.id, "goals_resume", { goalId: plain, idempotencyKey: "r1" });
    assert.equal(typeof free, "string", `nothing comes back, so nobody is asked: ${JSON.stringify(free)}`);
    assert.notEqual(await status(plain), "paused");

    const card = await turn(d, room, agent.id, "goals_resume", { goalId: strong, idempotencyKey: "r2" });
    assert.ok(typeof card !== "string", `the owner is asked: ${JSON.stringify(card).slice(0, 400)}`);
    assert.equal(card.capName, "goals.resume", "the question is about the start itself");
    assert.equal(await status(strong), "paused");
    assert.deepEqual(mayNow(strong), [], "nothing is given while the card waits");
    assert.match(JSON.stringify(await ok(d, "tasks.get", { taskId: card.taskId })), /Send anything to anyone/, "the card names what comes back");

    const yes = await call(d, "tasks.act", { taskId: card.taskId, action: "approve", idempotencyKey: "yes-1" });
    assert.equal(yes.status, 200, JSON.stringify(yes.data).slice(0, 600));
    assert.notEqual(await status(strong), "paused", "the owner's yes started it");
    assert.ok(mayNow(strong).includes("send *"), `the permission is back: ${JSON.stringify(mayNow(strong))}`);
    assert.deepEqual((await holds(d)).filter((h) => h.capName.startsWith("gate.")), [], "no second question");
  } finally {
    await d.stop();
  }
});
