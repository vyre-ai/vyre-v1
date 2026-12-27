// A step the license refuses has not run: the Run waits instead of failing, also when the step sends something or would be tried again, and goes on once when the license is back.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { engine, newRun } from "../fixtures/seed.ts";
import { PAUSE_LOOK_MS, drive, sweepWaits } from "../handlers/engine.ts";
import type { Executor, PlanStep } from "../handlers/engine.ts";
import { consumers } from "../impl.ts";
import { readWait } from "../projections.ts";

for (const step of [{ id: "send", effects: "outward" }, { id: "ai", key: "ai" }, { id: "note", effects: "write", retry: { max: 3, backoff: "fixed", baseMs: 1 } }] as PlanStep[])
  test(`${step.id}: waits for the license, and runs once when it is back`, async () => {
    const h = harness();
    const id = (await h.call("runs.start", newRun({ name: "Weekly summary" }), engine)).runId as string;
    const state = { licensed: false, ran: 0 };
    const exec: Executor = async () => {
      if (!state.licensed) throw Object.assign(new Error("no license"), { error: { code: "permission.license_required", message: "no license" } });
      return { output: { n: ++state.ran } };
    };
    const go = () => h.engineRun(engine, (ctx) => drive(ctx, id, [step], exec));
    const say = () => h.engineRun(engine, (ctx) => consumers["runs.ai_resumed"].run(ctx, { name: "license.changed", payload: { state: "active" } }));
    assert.deepEqual(await go(), { status: "waiting" });
    assert.equal(readWait(h.db, id)?.label, "an active license");
    h.advance(PAUSE_LOOK_MS);
    assert.deepEqual(await h.engineRun(engine, (ctx) => sweepWaits(ctx)), [id], "it looks again by itself");
    assert.deepEqual(await go(), { status: "waiting" }, "and waits on");
    state.licensed = true;
    assert.deepEqual(await say(), [id]);
    assert.deepEqual(await go(), { status: "succeeded" });
    assert.deepEqual(await say(), []);
    assert.equal(state.ran, 1);
  });
