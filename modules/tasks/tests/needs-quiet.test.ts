// A paused goal's cards wait with it: out of Needs you while somebody holds the goal, back when it goes on.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, newTask } from "../fixtures/seed.ts";
import { consumers } from "../impl.ts";

test("pausing a goal takes its cards out of Needs you, and going on brings them back", async () => {
  const h = harness();
  const made = async (over: Record<string, unknown>): Promise<string> =>
    (await h.call("tasks.create", newTask(over), { id: "svc_host", kind: "service" } as never)).task.id as string;
  const of = await made({ kind: "review", title: "Of the goal", notes: { "goal.id": "gol_x" } });
  const other = await made({ kind: "review", title: "Of nothing" });
  const list = async (): Promise<string[]> =>
    ((await h.call("tasks.needs_you", {}, { id: alice.id })).items as { task: { id: string } }[]).map((i) => i.task.id).sort();
  const told = (payload: Record<string, unknown>) => consumers["tasks.goal_quiet"].run({ db: h.db } as never, { payload });
  await told({ goalId: "gol_x", from: "active", to: "paused", quiet: true });
  assert.deepEqual(await list(), [other]);
  await told({ goalId: "gol_x", from: "paused", to: "active" });
  assert.deepEqual(await list(), [of, other].sort());
});
