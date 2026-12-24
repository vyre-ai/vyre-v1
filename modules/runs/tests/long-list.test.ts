// The task that says an automation failed closes on its next clean run, also when that run works through more entries than the engine looks back over.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { engine, newRun } from "../fixtures/seed.ts";

test("a clean run with a long list still closes the task about the failure before it", async () => {
  const h = harness();
  const closed: string[] = [];
  h.callee("tasks.create", () => ({ task: { id: "tsk_1" } }));
  h.callee("tasks.withdraw", (input) => {
    closed.push((input as { sourceId: string }).sourceId);
    return {};
  });
  const subject = { type: "automation", id: "aut_1" };
  const start = async (over: Record<string, unknown> = {}): Promise<string> => (await h.call("runs.start", newRun({ subject, ...over }), engine)).runId as string;
  const end = async (runId: string, status: string): Promise<void> => {
    h.advance(1000);
    await h.call("runs.finish", { runId, status }, engine);
  };

  const failed = await start();
  await end(failed, "failed");
  h.advance(1000);
  const whole = await start();
  // every entry of a list is a run inside the run, with the same automation
  for (let i = 0; i < 230; i++) await end(await start({ parentRun: whole }), "succeeded");
  await end(whole, "succeeded");
  assert.deepEqual(closed, [failed]);
});
