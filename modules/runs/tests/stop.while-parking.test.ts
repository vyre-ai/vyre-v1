// Stop pressed in the short moment while a Run gets ready to wait: the stop wins, whatever the Run was about to wait for, and no step is left waiting.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import type { Harness, HarnessOptions } from "../fixtures/db.ts";
import { engine, newRun } from "../fixtures/seed.ts";
import { drive } from "../handlers/engine.ts";
import type { Executor, PlanStep } from "../handlers/engine.ts";
import { allSteps, readWait } from "../projections.ts";

const parks: Executor = async (s) =>
  s.id === "wait"
    ? { wait: { reason: "background", on: "an event", event: { event: "run.child_terminal" } } }
    : { output: 1 };

async function check(options: (stop: () => Promise<void>) => HarnessOptions, exec: (stop: () => Promise<void>) => Executor, step: PlanStep): Promise<void> {
  let id = "";
  let stops = 0;
  const stop = async (): Promise<void> => {
    stops += 1;
    await h.call("runs.stop", { runId: id, reason: "stop" }, engine);
  };
  const h: Harness = harness(options(stop));
  id = (await h.call("runs.start", newRun({ name: "Intake" }), engine)).runId as string;
  const result = await h.engineRun(engine, (ctx) => drive(ctx, id, [step, { id: "after" }], exec(stop)));
  assert.equal(stops, 1, "the stop landed in the moment under test");
  assert.equal((await h.call("runs.get", { runId: id }, engine)).run.status, "stopped");
  assert.deepEqual(result, { status: "stopped" });
  assert.deepEqual(
    allSteps(h.db, id).map((s) => `${s.step}:${s.state}`),
    ["wait:stopped"],
  );
  assert.ok(!readWait(h.db, id), "nothing is left that could wake it");
}

test("a stop that lands while the Run looks up where the event log stands stays a stop", () =>
  check(
    (stop) => ({
      runEvents: {
        head: async () => {
          await stop();
          return 0;
        },
      } as NonNullable<HarnessOptions["runEvents"]>,
    }),
    () => parks,
    { id: "wait" },
  ));

test("a stop that lands while the person is asked for a missing key stays a stop", () =>
  check(
    (stop) => ({
      calls: {
        "tasks.create": async () => {
          await stop();
          return { task: { id: "tsk_1" } };
        },
      },
    }),
    () => async () => {
      throw { error: { code: "key.lost", message: "The key was lost." } };
    },
    { id: "wait" },
  ));

test("a stop that lands while the step itself runs leaves no step waiting", () =>
  check(
    () => ({}),
    (stop) => async (s, c) => {
      await stop();
      return parks(s, c);
    },
    { id: "wait" },
  ));
