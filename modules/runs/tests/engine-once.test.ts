// A step that reaches outside goes out once. "Try again" repeats it only when it is certain that the first try did not go out.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { engine, newRun } from "../fixtures/seed.ts";
import { drive } from "../handlers/engine.ts";
import type { PlanStep } from "../handlers/engine.ts";
import { allSteps } from "../projections.ts";
import { sayNothingLeft } from "../../../kernel/src/idempotency/index.ts";

const lost = (): Error =>
  Object.assign(new Error("lost"), {
    error: { code: "provider.network", message: "Mail could not be reached.", retryable: true },
  });

async function tries(over: Partial<PlanStep>, error: () => Error, start: Record<string, unknown> = {}) {
  const h = harness();
  const id = (await h.call("runs.start", newRun(start), engine)).runId as string;
  let n = 0;
  const plan: PlanStep[] = [{ id: "act", effects: "outward", retry: { max: 2, backoff: "none", baseMs: 0 }, ...over }];
  const r = await h.engineRun(engine, (ctx) =>
    drive(ctx, id, plan, async () => {
      n++;
      throw error();
    }),
  );
  return { n, status: r.status, error: allSteps(h.db, id).at(-1)?.error };
}

test("an outward step whose answer was lost is tried once, and says that it may have gone out", async () => {
  const r = await tries({}, lost);
  assert.equal(r.n, 1);
  assert.equal(r.status, "failed");
  assert.deepEqual(r.error, {
    code: "run.lost_step",
    message:
      "Mail could not be reached. It may or may not have gone out, so it was not tried again. Check, then retry the run from this step.",
  });
});

test("an outward step that certainly did not go out is tried again as often as its author asked", async () => {
  const r = await tries({}, () => sayNothingLeft(lost()));
  assert.equal(r.n, 3);
  assert.equal(r.error?.code, "provider.network");
});

test("a step that only reads or writes in the Space is tried again as before", async () => {
  assert.equal((await tries({ effects: "write" }, lost)).n, 3);
  assert.equal((await tries({ effects: "read" }, lost)).n, 3);
});

test("a step nobody asked to try again fails with its own error", async () => {
  const r = await tries({ retry: { max: 0, backoff: "none", baseMs: 0 } }, lost);
  assert.equal(r.n, 1);
  assert.equal(r.error?.code, "provider.network");
});

test("an invitation to guests and code that reaches a website go out once, though the plan calls them a write and a read", async () => {
  const invite: Partial<PlanStep> = { key: "calendar.create_event", effects: "write", input: { attendees: ["a@b.test"] } };
  const code: Partial<PlanStep> = { key: "code", effects: "read", input: { hosts: ["api.shop.test"] } };
  assert.equal((await tries(invite, lost)).n, 1);
  assert.equal((await tries(code, lost)).n, 1);
  assert.equal((await tries(invite, () => sayNothingLeft(lost()))).n, 3);
});

test("an event with no guests and code that reaches nothing are tried again as before", async () => {
  assert.equal((await tries({ key: "calendar.create_event", effects: "write", input: { attendees: [] } }, lost)).n, 3);
  assert.equal((await tries({ key: "code", effects: "read", input: { source: "return 1" } }, lost)).n, 3);
});
