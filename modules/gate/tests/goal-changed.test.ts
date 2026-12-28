// A question to start a goal is taken back when that goal changes, starts or ends, and no other question is touched.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { NOW, alice, as, bot, parkInput } from "../fixtures/seed.ts";
import { consumers } from "../impl.ts";
import { findHold } from "../projections.ts";

const svc = { id: "svc_host", kind: "service" as const };
let n = 0;
const ask = (h: ReturnType<typeof harness>, over: Record<string, unknown>) =>
  h.call("gate.park", parkInput({ payloadHash: `ph_g${++n}`, decisionId: `dec_g${n}`, ...over }), as(bot));

test("a changed, started or ended goal takes back its own open question, and the agent is told why", async () => {
  const spec = consumers["gate.goal_changed"];
  assert.deepEqual([...spec.on].sort(), ["goal.ended", "goal.resumed", "goal.started", "goal.updated"]);
  for (const [name, why] of [
    ["goal.updated", /changed after you asked/],
    ["goal.started", /has started already/],
    ["goal.ended", /has ended/],
    ["goal.resumed", /runs again already/],
  ] as const) {
    const h = harness();
    const mine = await ask(h, { capName: "goals.confirm", input: { goalId: "gol_a" } });
    const again = await ask(h, { capName: "goals.resume", input: { goalId: "gol_a" } });
    const other = await ask(h, { capName: "goals.confirm", input: { goalId: "gol_b" } });
    const mail = await ask(h, {});
    const done = await spec.run(h.ctxFor(null, svc), { name, at: NOW + 1, payload: { goalId: "gol_a" } });
    assert.deepEqual([...done].sort(), [mine.holdId, again.holdId].sort());
    assert.equal(findHold(h.db, again.holdId)!.state, "denied");
    assert.equal(findHold(h.db, mine.holdId)!.state, "denied");
    assert.equal(findHold(h.db, other.holdId)!.state, "held");
    assert.equal(findHold(h.db, mail.holdId)!.state, "held");
    assert.match(String(h.events.find((e) => e.name === "gate.denied")?.payload["note"]), why);
  }
});

test("a question asked after the change stays", async () => {
  const h = harness();
  h.advance(1000);
  const fresh = await ask(h, { capName: "goals.confirm", input: { goalId: "gol_a" } });
  const event = { name: "goal.updated", at: NOW + 500, payload: { goalId: "gol_a" } };
  assert.deepEqual(await consumers["gate.goal_changed"].run(h.ctxFor(null, svc), event), []);
  assert.equal(findHold(h.db, fresh.holdId)!.state, "held");
});

test("a yes pressed while the news of the change is on its way: nothing starts, and the question still goes away", async () => {
  for (const [capName, reason] of [["goals.confirm", "goal_changed"], ["goals.confirm", "not_draft"], ["goals.resume", "goal_changed"], ["goals.resume", "not_paused"], ["goals.confirm", "owner_only"]] as const) {
    const h = harness();
    const p = await ask(h, { capName, input: { goalId: "gol_a" } });
    const { decisionId, payloadHash } = findHold(h.db, p.holdId)!;
    const me = { id: alice.id, kind: "person" as const, device: "dev_1" };
    h.callee("tasks.get", () => ({ task: { blocks: [] } }));
    h.callee("gate.deny", (input) => h.call("gate.deny", input, { ...me, callerCap: "gate.release" }));
    h.callee(capName, async () => {
      // the change is heard while the yes is being carried out: the question can not be taken back at that moment
      const event = { name: "goal.updated", at: NOW + 1, payload: { goalId: "gol_a" } };
      assert.deepEqual(await consumers["gate.goal_changed"].run(h.ctxFor(null, svc), event), []);
      const error = { code: "validation.precondition_failed", message: "The goal changed after it was shown, so it did not start. Ask again.", details: { reason } };
      throw Object.assign(new Error(error.message), { error });
    });
    const approvalToken = h.sealToken({ task: p.taskId, hold: p.holdId, decision: decisionId, hash: payloadHash, by: alice.id, forPerson: null, device: "dev_1", exp: h.now() + 600_000 });
    await assert.rejects(h.call("gate.release", { holdId: p.holdId, taskId: p.taskId, approvalToken }, me));
    // a yes from somebody who may not give it leaves the question to the owner
    assert.equal(findHold(h.db, p.holdId)!.state, reason === "owner_only" ? "held" : "denied", `${capName} ${reason}`);
  }
});
