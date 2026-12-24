// ctx.approvedBy: the person who pressed yes on a held call that now runs, visible to the handler, and absent on an ordinary call.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

function rig() {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  const seen: Array<string | undefined> = [];
  const cap = { v: 1, name: "things.read", summary: "s", input: { type: "object" }, output: { type: "object" }, errors: [], resource: { type: "space" }, permission: null, level: "view", risk: "low", effects: "read", emits: [], idempotency: "natural", surfaces: {}, examples: [] } as unknown as CapabilityDef;
  const invoke = createInvoke({
    caps: indexCapabilities([cap]),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: () => (ctx: { approvedBy?: string }) => (seen.push(ctx.approvedBy), { ok: true }),
    commit: async () => [],
    now: () => 1_000,
  } as never);
  return { invoke, seen };
}
const seed = (o: Partial<CtxSeed> = {}): CtxSeed => ({ space: "spc_1", principal: { kind: "person", id: "usr_dana" }, ...o });

test("the handler sees who approved a held call that now runs, and nothing on an ordinary call", async () => {
  const { invoke, seen } = rig();
  await invoke("things.read", {}, seed());
  await invoke("things.read", {}, seed({ approvedBy: "usr_boss" }));
  assert.deepEqual(seen, [undefined, "usr_boss"]);
});
