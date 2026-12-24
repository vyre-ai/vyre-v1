// The gate hook never asks the rules about a capability in its hold-approval form (review D7-2), so even a rule that covers everything cannot free an agent to approve its own hold.
import test from "node:test";
import assert from "node:assert/strict";
import { createGateHook, approvesAHold } from "../src/daemon/gate-hook.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";
import type { CtxSeed } from "../src/invoke.ts";

const cap = (name: string, when: string): CapabilityDef =>
  ({ v: 1, name, effects: "write", gate: { act: "authority", scope: "rules", when } }) as unknown as CapabilityDef;
const agent: CtxSeed = { space: "spc_1", principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_p", thread: "thr_1" };

function hook() {
  const asked: string[] = [];
  const h = createGateHook({
    call: async (c: string) => {
      asked.push(c);
      return c === "gate.grants.take" ? { granted: true } : { hold: true };
    },
    unseal: () => new Uint8Array(),
    now: () => 0,
  } as never);
  return { h, asked };
}

test("a hold approval is recognised by its form, and nothing else is", () => {
  assert.equal(approvesAHold(cap("tasks.decide", "tasks.approves_hold(input)")), true);
  assert.equal(approvesAHold(cap("tasks.act", "tasks.act_decides(input)")), true);
  assert.equal(approvesAHold(cap("agents.update", "gate.by_actor(input)")), false);
});

test("a rule that would free everything is never asked about a hold approval, and still is for the rest", async () => {
  const a = hook();
  assert.equal(await a.h.allowed!(cap("tasks.decide", "tasks.approves_hold(input)"), { taskId: "tsk_1" }, agent), false);
  assert.deepEqual(a.asked, [], "the rules were not even asked");
  const b = hook();
  assert.equal(await b.h.allowed!(cap("agents.update", "gate.by_actor(input)"), { agentId: "agt_a" }, agent), true);
  assert.deepEqual(b.asked, ["gate.grants.take"]);
});
