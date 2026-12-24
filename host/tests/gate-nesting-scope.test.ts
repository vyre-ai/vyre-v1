// A parent's clearance covers a nested call only when the act AND the scope match (b3 G-2): a cleared authority/money parent never clears an authority/agents or authority/code child, and code is
// never cleared for a nested call at all. A rule-freed or approved parent clears only its own kind of effect.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, GateHook } from "../src/invoke.ts";
import { withGateNesting } from "../src/daemon/gate-nesting.ts";
import { clearKey } from "../../kernel/src/door/index.ts";

type DoorError = { error?: { code?: string; details?: { cap?: string; reason?: string } } };
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

type G = { act: string; scope?: string };
const cap = (name: string, gate: G): CapabilityDef =>
  ({ v: 1, name, summary: "s", input: { type: "object" }, output: { type: "object" }, errors: [], resource: { type: "space" }, permission: null, level: "view", risk: "low", effects: "write", emits: [], gate, audit: "always" }) as unknown as CapabilityDef;

function rig(parent: G, child: G) {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  const asked: string[] = [];
  const inner: GateHook = {
    applies: async (c) => {
      asked.push(c.name);
      return c.name === "parent.cap" ? null : { act: child.act };
    },
    whenApplied: () => true,
    park: async () => ({ taskId: "tsk_1" }),
    verify: () => false,
  } as unknown as GateHook;
  const invoke = createInvoke({
    caps: indexCapabilities([cap("parent.cap", parent), cap("child.cap", child)]),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: (name: string) =>
      name === "parent.cap"
        ? async (ctx: { call: (n: string, i: unknown) => Promise<unknown> }) => ({ nested: await ctx.call("child.cap", {}) })
        : () => ({ ran: true }),
    commit: async () => [],
    gate: withGateNesting(inner),
    now: () => 1_000,
  } as never);
  const seed: CtxSeed = { space: "spc_1", principal: { kind: "person", id: "usr_dana" } };
  return { invoke, seed, asked };
}

const held = (e: unknown, cap: string): boolean => {
  const x = (e as DoorError).error;
  return x?.code === "permission.needs_approval" && x?.details?.cap === cap;
};

test("clearKey: act for most acts, act and scope for authority, nothing for code or an unscoped authority", () => {
  assert.equal(clearKey({ act: "send" }), "send");
  assert.equal(clearKey({ act: "authority", scope: "money" }), "authority:money");
  assert.equal(clearKey({ act: "authority", scope: "code" }), null);
  assert.equal(clearKey({ act: "authority" }), null);
  assert.equal(clearKey({ act: "none" }), null);
  assert.equal(clearKey(undefined), null);
});

for (const child of [{ scope: "agents" }, { scope: "code" }, { scope: "keys" }, {}]) {
  test(`an authority/money parent does not clear an authority/${child.scope ?? "(no scope)"} child`, async () => {
    const { invoke, seed, asked } = rig({ act: "authority", scope: "money" }, { act: "authority", ...child });
    await assert.rejects(invoke("parent.cap", {}, seed), (e: unknown) => held(e, "child.cap"));
    assert.ok(asked.includes("child.cap"));
  });
}

test("an authority/money parent still clears an authority/money child", async () => {
  const { invoke, seed, asked } = rig({ act: "authority", scope: "money" }, { act: "authority", scope: "money" });
  const r = (await invoke("parent.cap", {}, seed)) as { output: { nested?: { ran?: boolean } } };
  assert.ok(!asked.includes("child.cap"));
  assert.equal(r.output.nested?.ran, true);
});

test("an authority/code parent clears nothing below it, not even another code call", async () => {
  const { invoke, seed } = rig({ act: "authority", scope: "code" }, { act: "authority", scope: "code" });
  await assert.rejects(invoke("parent.cap", {}, seed), (e: unknown) => held(e, "child.cap"));
});

test("a send parent still clears a send child (one approval, one send) and not an authority child", async () => {
  const same = rig({ act: "send" }, { act: "send" });
  const r = (await same.invoke("parent.cap", {}, same.seed)) as { output: { nested?: { ran?: boolean } } };
  assert.equal(r.output.nested?.ran, true);
  const other = rig({ act: "send" }, { act: "authority", scope: "agents" });
  await assert.rejects(other.invoke("parent.cap", {}, other.seed), (e: unknown) => held(e, "child.cap"));
});
