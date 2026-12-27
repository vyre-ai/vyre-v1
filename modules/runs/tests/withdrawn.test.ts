// A Run waiting for a withdrawn task stops; one waiting for another task goes on waiting.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { engine, newRun } from "../fixtures/seed.ts";
import { consumers } from "../impl.ts";
import { saveWait } from "../projections.ts";
import type { Run } from "../projections.ts";

test("a withdrawn task stops the Run that waits for it, and no other", async () => {
  const h = harness();
  const waitFor = async (taskId: string, key: string): Promise<string> => {
    const id = (await h.call("runs.start", newRun({ idempotencyKey: key }), engine)).runId as string;
    await h.call("runs.mark_waiting", { runId: id, reason: "approval", taskId }, engine);
    saveWait(h.db, { runId: id, reason: "approval", cancelOn: ["task.withdrawn"], taskId, createdAt: h.now() });
    return id;
  };
  const gone = await waitFor("tsk_gone", "k1");
  const other = await waitFor("tsk_other", "k2");

  const c = consumers["runs.task_withdrawn"];
  assert.deepEqual(c.on, ["task.withdrawn"]);
  await h.engineRun(engine, (ctx) => c.run(ctx, { name: "task.withdrawn", payload: { taskId: "tsk_gone" } }));

  const get = async (id: string): Promise<Run> => (await h.call("runs.get", { runId: id }, engine)).run as Run;
  assert.equal((await get(gone)).status, "stopped");
  assert.equal((await get(other)).status, "waiting");
  const ev = h.allEvents.filter((e) => e.name === "run.stopped").pop()!;
  assert.equal((ev.payload as { reason?: string }).reason, "The task it waited for was withdrawn.");
});
