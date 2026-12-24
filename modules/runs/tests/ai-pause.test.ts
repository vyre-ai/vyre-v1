// "Pause all AI" and an automation: the AI step that meets the pause has not run, so the Run waits instead of failing, and goes on once when the pause is lifted.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { engine, newRun } from "../fixtures/seed.ts";
import { PAUSE_LOOK_MS, drive, sweepWaits } from "../handlers/engine.ts";
import type { Executor, PlanStep } from "../handlers/engine.ts";
import { consumers } from "../impl.ts";
import { allSteps, readWait } from "../projections.ts";

const plan: PlanStep[] = [{ id: "prepare" }, { id: "summarise" } as PlanStep];

async function parked() {
  const h = harness();
  const id = (await h.call("runs.start", newRun({ name: "Weekly summary" }), engine)).runId as string;
  const state = { paused: true, asked: 0, prepared: 0 };
  const exec: Executor = async (s) => {
    if (s.id === "prepare") return { output: { n: ++state.prepared } };
    if (state.paused)
      throw Object.assign(new Error("AI is paused in this Space."), {
        error: { code: "permission.limit", message: "AI is paused in this Space.", details: { reason: "spend_paused" } },
      });
    return { output: { n: ++state.asked } };
  };
  const go = () => h.engineRun(engine, (ctx) => drive(ctx, id, plan, exec));
  assert.deepEqual(await go(), { status: "waiting" });
  assert.equal(readWait(h.db, id)?.label, "AI to be resumed");
  return { h, id, state, go };
}

test("a Run whose AI step meets the pause waits, and goes on when the pause is lifted", async () => {
  const { h, id, state, go } = await parked();
  const say = (name: string) =>
    h.engineRun(engine, (ctx) => consumers["runs.ai_resumed"].run(ctx, { name, payload: { by: "usr_owner" } }));
  state.paused = false;
  assert.deepEqual(await say("spend.resumed"), [id]);
  assert.deepEqual(await go(), { status: "succeeded" });
  assert.deepEqual(await say("spend.resumed"), [], "a second word wakes nothing");
  assert.equal(state.asked, 1, "the AI step ran once");
  assert.equal(state.prepared, 1, "the step before it was not run again");
  assert.equal(allSteps(h.db, id).at(-1)?.state, "succeeded");
});

test("a Run that never hears that the pause was lifted looks again by itself, and waits on while AI is still paused", async () => {
  const { h, id, state, go } = await parked();
  h.advance(PAUSE_LOOK_MS - 1);
  assert.deepEqual(await h.engineRun(engine, (ctx) => sweepWaits(ctx)), []);
  h.advance(1);
  assert.deepEqual(await h.engineRun(engine, (ctx) => sweepWaits(ctx)), [id]);
  assert.deepEqual(await go(), { status: "waiting" }, "still paused: it waits again, it does not fail");
  h.advance(PAUSE_LOOK_MS);
  state.paused = false;
  assert.deepEqual(await h.engineRun(engine, (ctx) => sweepWaits(ctx)), [id]);
  assert.deepEqual(await go(), { status: "succeeded" });
  assert.equal(state.asked, 1);
});
