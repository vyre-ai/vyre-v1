// Calls made inside a removal are asked like any other: what follows for the person who goes runs as the host (seams/leaver.ts). Only the leaver's own assistant folder goes to the trash without a question.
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
test("an agent's own call inside a removal is still asked: the yes to a removal settles nothing else", async () => {
  const seed = { callerCap: "members.remove", clearedActs: [clearKey(capOf("members.remove").gate)!] };
  for (const c of ["access.roles.assign", "access.groups.add_member"]) assert.equal(await asked(c, seed), true, c);
});

const leaver: Partial<CtxSeed> = {
  principal: { kind: "service", id: "svc_host" },
  preAuth: true,
  origin: "hook",
  callerCap: "host.hook.consumer.agents.person_left",
  callerModule: "agents",
};
test("after a removal the host puts the leaver's own assistant folder in the trash without a second question", async () => {
  assert.equal(await asked("files.folder.delete", leaver), false);
});
const deleted: Partial<CtxSeed> = {
  ...leaver,
  callerCap: "host.hook.consumer.projects.deleted_folder",
  callerModule: "projects",
};
test("after a person deleted a project the host puts its folder in the trash without a second question, and no other work of that module does", async () => {
  assert.equal(await asked("files.folder.delete", deleted), false);
  for (const o of [
    { callerCap: "host.hook.consumer.projects.record_folder" },
    { callerModule: "agents" },
    { callerCap: leaver.callerCap },
    { principal: { kind: "agent", id: "agt_1" } },
    { forwarded: true },
  ] as Partial<CtxSeed>[])
    assert.equal(await asked("files.folder.delete", { ...deleted, ...o }), true, JSON.stringify(o));
  assert.equal(await asked("files.delete", deleted), true, "nothing but the folder");
});
test("a folder delete by anyone else, from anywhere else, or as somebody's step is still asked", async () => {
  const other: Partial<CtxSeed>[] = [
    { principal: { kind: "agent", id: "agt_1" } },
    { principal: { kind: "service", id: "svc_flow" } },
    { preAuth: undefined },
    { origin: "gate" },
    { callerCap: undefined },
    { callerCap: "host.hook.consumer.agents.file_version" },
    { callerModule: "app_x" },
    { forwarded: true },
    { step: { automationId: "aut_1", stepId: "s1" } as unknown as CtxSeed["step"] },
  ];
  for (const o of other) assert.equal(await asked("files.folder.delete", { ...leaver, ...o }), true, JSON.stringify(o));
  assert.equal(await asked("files.delete", leaver), true, "nothing but the folder");
});
