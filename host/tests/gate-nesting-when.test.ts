// A parent's act is cleared for the calls its handler makes only if its Gate really settled it (b10's note on gate-nesting): a parent whose `when` was false settled nothing, so a nested call of the same act
// is judged on its own input; a parent whose Gate applied and was let through still clears it, so one approval covers one effect.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, GateHook } from "../src/invoke.ts";
import { withGateNesting } from "../src/daemon/gate-nesting.ts";

type DoorError = { error?: { code?: string; details?: { cap?: string; reason?: string } } };
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const cap = (name: string, gate: { act: string; scope?: string; when?: string } | undefined): CapabilityDef =>
  ({ v: 1, name, summary: "s", input: { type: "object" }, output: { type: "object" }, errors: [], resource: { type: "space" }, permission: null, level: "view", risk: "low", effects: "write", emits: [], idempotency: "natural", surfaces: {}, examples: [], ...(gate ? { gate } : {}) }) as unknown as CapabilityDef;

function rig(parentApplies: boolean) {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  const asked: string[] = [];
  const inner: GateHook = {
    applies: async (c, input) => {
      asked.push(c.name);
      if (c.name === "parent.act") return parentApplies ? null : null; // the parent itself is let through here (a rule, or no hold)
      return { act: "authority" }; // the nested capability would hold
    },
    whenApplied: () => parentApplies,
    park: async () => ({ taskId: "tsk_1" }),
    verify: () => false,
  } as unknown as GateHook;
  const invoke = createInvoke({
    caps: indexCapabilities([cap("parent.act", { act: "authority", scope: "agents", when: "x.y(input)" }), cap("nested.act", { act: "authority", scope: "agents" })]),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: (name: string) =>
      name === "parent.act"
        ? async (ctx: { call: (n: string, i: unknown) => Promise<unknown> }) => ({ nested: await ctx.call("nested.act", {}) })
        : () => ({ ran: true }),
    commit: async () => [],
    gate: withGateNesting(inner),
    now: () => 1_000,
  } as never);
  const seed: CtxSeed = { space: "spc_1", principal: { kind: "person", id: "usr_dana" } };
  return { invoke, seed, asked };
}

test("a parent whose Gate did not apply to its input does not clear the act for what its handler calls", async () => {
  const { invoke, seed, asked } = rig(false);
  await assert.rejects(invoke("parent.act", {}, seed), (e: unknown) => (e as DoorError).error?.code === "permission.needs_approval" && (e as DoorError).error?.details?.cap === "nested.act");
  assert.ok(asked.includes("nested.act"), "the nested call was judged by the Gate itself");
});

test("a parent whose Gate applied and let it through clears the same act for what its handler calls", async () => {
  const { invoke, seed, asked } = rig(true);
  const r = (await invoke("parent.act", {}, seed)) as { output: { nested?: { ran?: boolean } } };
  assert.ok(!asked.includes("nested.act"), "one approval covers one effect: the nested call was not asked again");
  assert.equal(r.output.nested?.ran, true);
});
