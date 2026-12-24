// What an automation did is written by Vyre alone: a goal counts from its newest run, so nobody else may file one or add to one.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, reasonOf } from "../fixtures/db.ts";
import { alice, bot, engine, newRun } from "../fixtures/seed.ts";
import type { Caller } from "../fixtures/seed.ts";

const subject = { type: "automation", id: "aut_one" };
/** alice owns the automation, so nothing but this rule stands in the way */
const others: Record<string, Caller> = {
  "a person": { ...alice, depth: 0 },
  "an agent": { ...bot, depth: 0 },
  "another module": { ...alice, depth: 1, callerModule: "connectors" },
  "a module without a name": { ...alice, depth: 1 },
  "the module's name on a direct call": { ...alice, depth: 0, callerModule: "automations" },
  "a service somebody made": { id: `svc_${"a1".repeat(16)}`, kind: "service", depth: 0 },
};
const module: Caller = { ...alice, depth: 1, callerModule: "automations" };

for (const [name, who] of Object.entries(others))
  test(`${name} cannot file a run under an automation, add a step to one or finish one`, async () => {
    const h = harness({ authorize: () => true });
    const no = (cap: string, input: Record<string, unknown>): Promise<void> =>
      assert.rejects(h.call(cap, input, who), (e) => {
        assert.equal(reasonOf(e), "automation_run", cap);
        return true;
      });
    for (const kind of ["automation", "automation_test", "wait"])
      await no("runs.start", newRun({ kind, owner: who.kind === "service" ? who.id : alice.id, subject }));
    for (const kind of ["automation", "automation_test"]) {
      const { runId } = await h.call("runs.start", newRun({ kind, subject }), module);
      await no("runs.record_step", { runId, step: "n1", attempt: 1, state: "succeeded" });
      await no("runs.finish", { runId, status: "succeeded" });
      assert.equal((await h.call("runs.get", { runId }, engine)).run.status, "queued");
    }
  });

test("the automations module and the host still write them, and everybody still starts their other runs", async () => {
  const h = harness();
  for (const who of [module, engine]) {
    const { runId } = await h.call("runs.start", newRun({ subject }), who);
    await h.call("runs.record_step", { runId, step: "n1", attempt: 1, state: "succeeded" }, who);
    assert.equal((await h.call("runs.finish", { runId, status: "succeeded" }, who)).run.status, "succeeded");
  }
  const own = newRun({ kind: "routine", subject: { type: "record", id: "rec_one" } });
  assert.match((await h.call("runs.start", own, { ...alice, depth: 0 })).runId, /^run_/);
});
