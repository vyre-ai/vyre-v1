// One yes to deleting a page covers ending whom it was shared with, and only that.
import test from "node:test";
import assert from "node:assert/strict";
import type { CtxSeed, GateHook } from "../src/invoke.ts";
import { withGateNesting } from "../src/daemon/gate-nesting.ts";
import { registry } from "../../generated/registry.ts";
import { clearKey } from "../../kernel/src/door/index.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const defs = JSON.parse(JSON.stringify(registry)) as unknown;
const capOf = (name: string): CapabilityDef => {
  const todo: unknown[] = [defs];
  while (todo.length) {
    const v = todo.pop();
    if (v === null || typeof v !== "object") continue;
    if ((v as { name?: unknown }).name === name && "gate" in v) return v as CapabilityDef;
    todo.push(...Object.values(v));
  }
  throw new Error(`no capability ${name}`);
};
const asked = async (cap: string, seed: Partial<CtxSeed>): Promise<boolean> => {
  const inner = { applies: async () => ({ act: "authority" }), park: async () => ({ taskId: "tsk_1" }), verify: () => false } as unknown as GateHook;
  const full = { space: "spc_1", principal: { kind: "agent", id: "agt_1" }, ...seed } as CtxSeed;
  return (await withGateNesting(inner).applies(capOf(cap), {}, full)) !== null;
};
const settled = (outer: string): string[] => [clearKey(capOf(outer).gate)!];

test("a page somebody said yes to deleting stops being shared without a second question, and only that", async () => {
  const seed = { callerModule: "sites", callerCap: "sites.delete", clearedActs: settled("sites.delete") };
  assert.equal(await asked("access.unshare", seed), false);
  for (const c of ["access.share", "devices.revoke", "access.roles.unassign"]) assert.equal(await asked(c, seed), true, c);
  assert.equal(await asked("access.unshare", {}), true, "on its own");
  assert.equal(await asked("access.unshare", { callerModule: "sites", callerCap: "sites.delete" }), true, "without the yes");
  assert.equal(await asked("access.unshare", { callerModule: "sites", callerCap: "sites.delete", clearedActs: ["admit"] }), true, "with a yes to something else");
  for (const callerModule of [undefined, "chat"]) assert.equal(await asked("access.unshare", { ...seed, callerModule }), true, `from ${callerModule ?? "no module"}`);
  assert.equal(await asked("access.unshare", { callerCap: "members.remove", clearedActs: ["delete"] }), true, "inside other work");
});
