// The engine keeps its own books through calls nobody else may make. Who counts as the engine is decided in one place, isEngineCall, and everybody who only looks like it is refused.
import test from "node:test";
import assert from "node:assert/strict";
import { isEngineCall } from "./trust.ts";

const person = { kind: "person", id: "usr_sana" };
const agent = { kind: "agent", id: "agt_scout" };
const engine = { depth: 0, origin: "engine", principal: person };

test("isEngineCall: the engine itself, for the person a turn runs for, and the host's own services", () => {
  assert.equal(isEngineCall(engine), true);
  assert.equal(isEngineCall({ depth: 0, principal: { kind: "service", id: "svc_host" } }), true);
  assert.equal(isEngineCall({ depth: 0, principal: { kind: "service", id: "svc_engine" } }), true);
});

test("isEngineCall: an agent's own tool call is refused, although the engine carries it", () => {
  assert.equal(isEngineCall({ ...engine, principal: agent }), false);
});

test("isEngineCall: a call made by another capability is refused", () => {
  assert.equal(isEngineCall({ ...engine, depth: 1 }), false);
});

test("isEngineCall: a call only forwarded for someone is refused", () => {
  assert.equal(isEngineCall({ ...engine, forwarded: true }), false);
});

test("isEngineCall: a person's own call, a service somebody made and a call without a caller are refused", () => {
  assert.equal(isEngineCall({ ...engine, origin: "ui" }), false);
  assert.equal(isEngineCall({ depth: 0, principal: person }), false);
  assert.equal(isEngineCall({ ...engine, principal: { kind: "service", id: "svc_made_by_a_member" } }), false);
  assert.equal(isEngineCall({ depth: 0, origin: "engine" }), false);
});
