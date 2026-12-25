// Who is asked when an agent wants to change a table (daemon/table-rules.ts): the person it works for in a chat, and nobody else.
import test from "node:test";
import assert from "node:assert/strict";
import { asksForTable } from "../src/daemon/table-rules.ts";
import type { CtxSeed } from "../src/invoke.ts";

const chat = { space: "spc_1", principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_dana", thread: "thr_1" } as unknown as CtxSeed;
const asks = (over: Partial<CtxSeed> = {}, cap = "schema.apply", depth = 0): boolean => asksForTable(cap, { ...chat, ...over }, depth);

test("an agent in a chat asks the person it works for", () => {
  assert.equal(asks(), true);
});

test("only a person is asked: never another agent, a service, or nobody", () => {
  for (const actingFor of ["agt_b", "svc_1", undefined]) assert.equal(asks({ actingFor } as Partial<CtxSeed>), false, String(actingFor));
});

test("a step of an automation asks nobody this way", () => {
  assert.equal(asks({ step: { automationId: "aut_1", nodeId: "n", defHash: "h" } }), false);
});

test("nor does a call inside another, one that was answered, one outside a chat, a person's own, or another action", () => {
  assert.equal(asks({}, "schema.apply", 1), false);
  assert.equal(asks({ approval: "dec_1" } as unknown as Partial<CtxSeed>), false);
  assert.equal(asks({ thread: undefined } as unknown as Partial<CtxSeed>), false);
  assert.equal(asks({ principal: { kind: "person", id: "usr_dana" } }), false);
  assert.equal(asks({}, "schema.layout.set"), false);
});
