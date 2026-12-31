// Changing the version or the release channel of the server is a person's: an agent or an app from outside is refused at once, never put on a card whose one yes would update the company's server.
import test from "node:test";
import assert from "node:assert/strict";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, InvokeDeps } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const cap = (name: string, effects: string): CapabilityDef =>
  ({ name, v: 1, effects, level: "manage", permission: null, emits: [], risk: "high", audit: "none", idempotency: "none", resource: { type: "space" }, gate: { act: "authority" } }) as unknown as CapabilityDef;
const CHANGES = ["updates.channel_set", "updates.apply", "updates.rollback"];
function rig(effect: "allow" | "deny" = "allow") {
  const did: string[] = [];
  const audits: string[] = [];
  const deps = {
    caps: indexCapabilities([...CHANGES.map((n) => cap(n, "write")), cap("updates.status", "read")]),
    audit: async (r: { class: string; reason: string }) => void audits.push(`${r.class}:${r.reason}`),
    validateInput: () => [],
    authorize: () => ({ effect, reason: effect === "deny" ? "role_lacks_permission" : "ok", steps: [], obligations: [], decisionId: "dec_1" }),
    handler: () => async () => {
      did.push("ran");
      return { ok: true };
    },
    commit: async (b: { events: unknown[] }) => b.events,
    gate: {
      applies: (c: CapabilityDef, _i: unknown, s: CtxSeed) => (s.principal.kind === "agent" && c.effects !== "read" ? { act: "authority" } : null),
      verify: () => false,
      park: async () => {
        did.push("card");
        return { taskId: "tsk_1" };
      },
      mode: () => undefined,
      allowed: async () => false,
    },
    log: { debug() {}, info() {}, warn() {}, error() {} },
  } as unknown as InvokeDeps;
  return { invoke: createInvoke(deps), did, audits };
}
const outside: CtxSeed = { space: "spc_1", principal: { kind: "agent", id: "agt_app" }, actingFor: "usr_a", origin: "mcp", askPerson: "role" } as unknown as CtxSeed;
const refused = (e: { error?: { message?: string } }): boolean => /Only a person updates the server/.test(e.error?.message ?? "");

test("an app from outside is refused a change of version or channel, with no card, allowed or not", async () => {
  for (const effect of ["allow", "deny"] as const)
    for (const name of CHANGES) {
      const r = rig(effect);
      await assert.rejects(r.invoke(name, {}, outside), refused, `${name} ${effect}`);
      assert.deepEqual(r.did, [], `${name} ${effect}`);
      assert.deepEqual(r.audits, ["deny:person_only"], `${name} ${effect}`);
    }
});

test("an agent in a chat is refused in every mode, and so is a call that runs as the person for an agent", async () => {
  for (const chatMode of ["auto", "ask", "never", undefined] as const) {
    const r = rig();
    await assert.rejects(r.invoke("updates.apply", {}, { space: "spc_1", principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_a", thread: "thr_1", chatMode } as unknown as CtxSeed), refused, String(chatMode));
    assert.deepEqual(r.did, [], String(chatMode));
  }
  const r = rig();
  await assert.rejects(r.invoke("updates.apply", {}, { space: "spc_1", principal: { kind: "person", id: "usr_a" }, forAgent: "agt_app" } as unknown as CtxSeed), refused);
  assert.deepEqual(r.did, []);
});

test("a person updates as before, and anyone allowed may still look", async () => {
  const r = rig();
  for (const name of CHANGES) await r.invoke(name, {}, { space: "spc_1", principal: { kind: "person", id: "usr_a" } } as unknown as CtxSeed);
  await r.invoke("updates.status", {}, outside);
  assert.deepEqual(r.did, ["ran", "ran", "ran", "ran"]);
});
