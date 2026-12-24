// The host's replay of erasures after a restore (governance.tombstones.reapply, named in HOST_REPLAYS) settles the deletes it makes, even though its own Gate `when` is never true. Nobody else gets that:
// not a person, not another host call that carries a request (members.accept, chat.helper.restart, any other replay), not a tenant service, not the host without preAuth, not the host on a person's standing.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, GateHook } from "../src/invoke.ts";
import { withGateNesting } from "../src/daemon/gate-nesting.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

type DoorError = { error?: { code?: string; details?: { cap?: string } } };
const cap = (name: string, gate: { act: string; when?: string } | undefined): CapabilityDef =>
  ({ v: 1, name, summary: "s", input: { type: "object" }, output: { type: "object" }, errors: [], resource: { type: "space" }, permission: null, level: "view", risk: "low", effects: "write", emits: [], idempotency: "natural", surfaces: {}, examples: [], ...(gate ? { gate } : {}) }) as unknown as CapabilityDef;

function rig(parent: string) {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  const asked: string[] = [];
  const inner = {
    applies: async (c: CapabilityDef) => {
      asked.push(c.name);
      return c.name === "records.delete" ? { act: "delete" } : null; // the delete would hold; the parent's own Gate never applies
    },
    whenApplied: () => false,
    park: async () => ({ taskId: "tsk_1" }),
    verify: () => false,
  } as unknown as GateHook;
  const invoke = createInvoke({
    caps: indexCapabilities([cap(parent, { act: "delete", when: "actor.kind != actor.kind" }), cap("records.delete", { act: "delete" })]),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: (name: string) => (name === parent ? async (ctx: { call: (n: string, i: unknown) => Promise<unknown> }) => ({ nested: await ctx.call("records.delete", {}) }) : () => ({ ran: true })),
    commit: async () => [],
    gate: withGateNesting(inner),
    now: () => 1_000,
  } as never);
  return { invoke, asked };
}
const host: CtxSeed = { space: "spc_1", principal: { kind: "service", id: "svc_host" }, preAuth: true };
const refusedAt = (e: unknown) => (e as DoorError).error?.details?.cap === "records.delete";

test("the host's replay after a restore covers the deletes it makes", async () => {
  const { invoke, asked } = rig("governance.tombstones.reapply");
  const r = (await invoke("governance.tombstones.reapply", {}, host)) as { output: { nested?: { ran?: boolean } } };
  assert.equal(r.output.nested?.ran, true);
  assert.ok(!asked.includes("records.delete"), "the delete was not asked about again");
});

test("any other host call with preAuth still asks for its nested delete: another replay, a helper restart, a member accepting", async () => {
  for (const parent of ["governance.other_replay", "chat.helper.restart", "members.accept"]) {
    const { invoke, asked } = rig(parent);
    await assert.rejects(invoke(parent, {}, host), refusedAt, parent);
    assert.ok(asked.includes("records.delete"), parent);
  }
});

test("the host without preAuth is not let in; a person's call is judged like any other and the delete holds", async () => {
  await assert.rejects(rig("governance.tombstones.reapply").invoke("governance.tombstones.reapply", {}, { ...host, preAuth: false }));
  const { invoke, asked } = rig("governance.tombstones.reapply");
  await assert.rejects(invoke("governance.tombstones.reapply", {}, { space: "spc_1", principal: { kind: "person", id: "usr_dana" } } as CtxSeed), refusedAt);
  assert.ok(asked.includes("records.delete"));
});

test("the host running something on a person's standing (forwarded), or a tenant service, gets no cover", async () => {
  for (const seed of [{ ...host, forwarded: true }, { space: "spc_1", principal: { kind: "service", id: "svc_" + "a".repeat(32) }, preAuth: true }] as CtxSeed[]) {
    const { invoke, asked } = rig("governance.tombstones.reapply");
    await assert.rejects(invoke("governance.tombstones.reapply", {}, seed), refusedAt);
    assert.ok(asked.includes("records.delete"));
  }
});
