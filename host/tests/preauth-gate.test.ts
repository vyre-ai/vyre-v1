// The caller before sign-in is not an outside actor on the capabilities that prove themselves by a credential (sign-in, the claim of a fresh Space, a join) and must not be held there. The exemption needs
// the id AND the flag the gateway sets for those capabilities (b3 P-1): a form visitor or a link holder also has an act_anon_* id, and is still held.
import assert from "node:assert/strict";
import test from "node:test";
import { actorLike, heldCaller, moduleWhens } from "../src/daemon/gate-hook.ts";
import { preAuthSession } from "../src/daemon/preauth.ts";

const headers = { "x-forwarded-for": "203.0.113.9" };
const anon = preAuthSession("spc_x", "anonymous", headers).principal;
const pending = preAuthSession("spc_x", "pending", headers).principal;

test("the id alone does not exempt: actorLike still counts act_anon_* as an outside actor", () => {
  assert.equal(actorLike(anon), true);
  assert.equal(actorLike(pending), true);
});

test("a preauth caller on a preauth capability is not held; the same id without the flag is", () => {
  assert.equal(heldCaller({ principal: anon, preAuth: true }), false);
  assert.equal(heldCaller({ principal: pending, preAuth: true }), false);
  assert.equal(heldCaller({ principal: anon }), true, "a form visitor or link holder");
  assert.equal(heldCaller({ principal: anon, preAuth: false }), true);
});

test("the flag does not exempt anyone who is not a preauth id: an agent, an outside actor, a tenant service, a forged id", () => {
  for (const principal of [
    { kind: "agent", id: "agt_a" },
    { kind: "actor", id: "act_0123456789abcdef01" },
    { kind: "service", id: "svc_site_x" },
    { kind: "actor", id: "act_anon_not-hex" },
    { kind: "agent", id: "act_anon_0123456789abcdef" },
  ])
    assert.equal(heldCaller({ principal, preAuth: true }), true, `${principal.kind} ${principal.id}`);
});

test("gate.by_actor lets the first sign-in and the owner claim through and holds an agent and a visitor", async () => {
  const by = moduleWhens(new Map(), () => null, async () => ({}))["gate.by_actor"]!;
  assert.equal(await by({}, { principal: anon, preAuth: true } as never), false);
  assert.equal(await by({}, { principal: anon } as never), true);
  assert.equal(await by({}, { principal: { kind: "agent", id: "agt_a" }, preAuth: true } as never), true);
});
