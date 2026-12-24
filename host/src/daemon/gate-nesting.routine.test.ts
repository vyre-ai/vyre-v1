// The one call the Gate lets through for a routine's clock (guard apft9rbc), and every way of being nearly that call, which it still judges.
import test from "node:test";
import assert from "node:assert/strict";
import { withGateNesting } from "./gate-nesting.ts";
import type { GateHook } from "../invoke.ts";

const asked = { act: "authority" } as unknown as ReturnType<GateHook["applies"]>;
const hook = withGateNesting({ applies: () => asked } as unknown as GateHook);
const input = { cap: "agents.routine.fire", agentId: "agt_1", person: "usr_1", owner: { kind: "agent_routine", id: "rtn_1" } };
const seed = { principal: { kind: "agent", id: "agt_1" }, actingFor: "usr_1", callerCap: "agents.routine.save", callerModule: "agents", depth: 1 };
const judge = (i: object, s: object, cap = "scheduler.schedule") => hook.applies({ name: cap } as never, i as never, s as never);

test("an agent saving its own routine sets that routine's clock without a second question", async () => {
  assert.equal(await judge(input, seed), null);
});

test("anything that is not exactly that is still judged by the Gate", async () => {
  const other: Array<[string, object, object, string?]> = [
    ["another capability", input, seed, "scheduler.reschedule_all"],
    ["scheduled by the agent itself, not by saving", input, { ...seed, callerCap: undefined, callerModule: undefined, depth: 0 }],
    ["another caller", input, { ...seed, callerCap: "records.create" }],
    ["a same named capability from another module", input, { ...seed, callerModule: "apps" }],
    ["forwarded", input, { ...seed, forwarded: true }],
    ["an Automation's step", input, { ...seed, step: { runId: "run_1" } }],
    ["a person", input, { ...seed, principal: { kind: "person", id: "usr_1" } }],
    ["straight from outside, even naming the save", input, { ...seed, depth: 0 }],
    ["no depth said", input, { ...seed, depth: undefined }],
    ["not an agent, though it names itself", input, { ...seed, principal: { kind: "outside", id: "agt_1" } }],
    ["a service", input, { ...seed, principal: { kind: "service", id: "agt_1" } }],
    ["another person", { ...input, person: "usr_2" }, seed],
    ["a clock that runs something else", { ...input, cap: "mail.send" }, seed],
    ["a clock that is not a routine's", { ...input, owner: { kind: "person", id: "usr_1" } }, seed],
  ];
  for (const [name, i, s, cap] of other) assert.deepEqual(await judge(i, s, cap), asked, name);
});

// the save names the agent; saving for another agent is asked about as a whole, and that one yes covers its clock
test("the clock of a routine saved for another agent is not a second question", async () => {
  assert.equal(await judge({ ...input, agentId: "agt_2" }, seed), null);
});
