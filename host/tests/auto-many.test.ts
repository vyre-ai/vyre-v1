// The Gate hook and many deletes in one job: what it counts, for whom, and what it says when the count is full.
import test from "node:test";
import assert from "node:assert/strict";
import { createGateHook } from "../src/daemon/gate-hook.ts";
import type { CtxSeed } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const cap = (name: string): CapabilityDef =>
  ({ v: 1, name, effects: "write", gate: { act: "delete" } }) as unknown as CapabilityDef;
const agent: CtxSeed = {
  space: "spc_1",
  principal: { kind: "agent", id: "agt_a" },
  actingFor: "usr_p",
  thread: "thr_helper",
  chatMode: "auto",
};
interface World {
  full?: boolean;
  outside?: boolean;
}
function world(w: World = {}) {
  const bins: unknown[] = [];
  const parks: Record<string, unknown>[] = [];
  const hook = createGateHook({
    call: async (c: string, i: Record<string, unknown>) => {
      if (c === "gate.effective_rule") return { hold: true };
      if (c === "gate.park") {
        parks.push(i);
        return { taskId: "tsk_1", holdId: "hld_1" };
      }
      if (c !== "gate.grants.take") return {};
      if (i["bin"] !== undefined) {
        bins.push(i["bin"]);
        return w.full ? { granted: false } : { granted: true, spent: ["grt_1"] };
      }
      return { granted: i["outside"] !== undefined && !w.outside };
    },
    threads: (t: string) => (t === "thr_helper" ? ["thr_helper", "thr_mid", "thr_top"] : [t]),
    unseal: () => new Uint8Array(),
    now: () => 0,
  } as never);
  return { hook, bins, parks };
}
const lead = { type: "lead", recordId: "rec_1" };

test("a delete is counted for the person, in the topmost chat, by its table", async () => {
  const w = world();
  assert.equal(await w.hook.applies(cap("records.delete"), { ...lead }, agent), null);
  assert.equal(await w.hook.applies(cap("automations.delete"), { automationId: "aut_1" }, agent), null);
  const at = { person: "usr_p", threadId: "thr_top", from: "thr_helper" };
  assert.deepEqual(w.bins, [
    { ...at, target: "records.delete:lead" },
    { ...at, target: "automations.delete" },
  ]);
});

test("when the count is full the delete asks, and the question is about the rest of the job", async () => {
  const w = world({ full: true });
  const input = { ...lead };
  assert.notEqual(await w.hook.applies(cap("records.delete"), input, agent), null);
  await w.hook.park({ cap: cap("records.delete"), input, seed: agent, act: "delete", traceId: "0".repeat(32) } as never);
  assert.deepEqual(w.parks[0]?.["rest"], { person: "usr_p", threadId: "thr_top" });
});

test("a delete that asks for another reason is an ordinary question and is not counted", async () => {
  const w = world({ outside: true });
  const input = { ...lead };
  assert.notEqual(await w.hook.applies(cap("records.delete"), input, agent), null);
  await w.hook.park({ cap: cap("records.delete"), input, seed: agent, act: "delete", traceId: "0".repeat(32) } as never);
  assert.equal(w.parks[0]?.["rest"], undefined);
  assert.deepEqual(w.bins, []);
});

test("Never ask does not count and does not ask", async () => {
  const w = world({ full: true });
  assert.equal(await w.hook.applies(cap("records.delete"), { ...lead }, { ...agent, chatMode: "never" }), null);
  assert.deepEqual(w.bins, []);
});

test("Ask first asks for each delete, as before", async () => {
  const w = world();
  assert.notEqual(await w.hook.applies(cap("records.delete"), { ...lead }, { ...agent, chatMode: "ask" }), null);
  assert.deepEqual(w.bins, []);
});
