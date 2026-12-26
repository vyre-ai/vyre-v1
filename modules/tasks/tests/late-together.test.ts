// Many steps that sat too long are told as one notice, not a heap of them: a phone does not ring twenty times in a minute.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { DAY, alice, bot, newTask } from "../fixtures/seed.ts";

const svc = { id: "svc_host", kind: "service" as const };

const stuck = async (h: Harness, n: number): Promise<void> => {
  for (let i = 0; i < n; i++) {
    const made = await h.call("tasks.create", newTask({ title: `Waits ${i}`, assigned: bot, reviewer: alice }), { id: alice.id });
    const id = (made as { task: { id: string } }).task.id;
    const agent = { id: bot.id, kind: "agent" as const };
    await h.call("tasks.transition", { taskId: id, to: "doing" }, agent);
    await h.call("tasks.transition", { taskId: id, to: "in_review", note: "ready" }, agent);
  }
  h.advance(2 * DAY);
};
/** What each notice of one clock pass is: how many it stands for, or quiet. The harness keeps only the last call's events. */
const told = async (h: Harness): Promise<string[]> => {
  await h.call("tasks.clock", {}, svc);
  return h.events
    .filter((e) => e.name === "task.nudged" && e.payload["why"] === "waiting_on_decision")
    .map((e) => (e.payload["quiet"] === true ? "quiet" : String(e.payload["many"] ?? "one")));
};

test("three are told one by one", async () => {
  const h = harness();
  await stuck(h, 3);
  assert.deepEqual(await told(h), ["one", "one", "one"]);
});

test("more than three are one notice that says how many, and the others are quiet", async () => {
  const h = harness();
  await stuck(h, 12);
  const said = await told(h);
  assert.deepEqual(said.filter((s) => s !== "quiet"), ["12"]);
  assert.equal(said.length, 12, "each is still recorded, for automations and history");
  assert.deepEqual(await told(h), [], "said once");
});
