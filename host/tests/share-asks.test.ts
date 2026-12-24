// Which shares by an agent ask, and which steps are covered by a yes already given.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxSeed, GateHook } from "../src/invoke.ts";
import { shareAsks } from "../src/daemon/share-asks.ts";
import { withGateNesting } from "../src/daemon/gate-nesting.ts";
import { clearKey } from "../../kernel/src/door/index.ts";
import { registry } from "../../generated/registry.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const AGENT = { kind: "agent", id: "agt_1" } as const;
const BEN = { kind: "person", id: "usr_ben" };
const FOLDER = { type: "folder", id: "fld_1" };
type Seed = Parameters<ReturnType<typeof shareAsks>>[1];

const ask = (input: Record<string, unknown>, seed: Partial<Seed> = {}, reads: Record<string, unknown> = {}): Promise<boolean> =>
  shareAsks(
    async (cap) => {
      if (!(cap in reads)) throw new Error(`not readable: ${cap}`);
      return reads[cap];
    },
    (s) => s.principal.kind !== "person",
  )({ resource: FOLDER, subject: BEN, level: "view", ...input }, { principal: AGENT, actingFor: "usr_anna", ...seed } as Seed);
const has = (...grants: unknown[]) => ({ "access.grants.list": { grants } });

test("new access asks; what they have already does not", async () => {
  assert.equal(await ask({}, {}, has()), true);
  assert.equal(await ask({}, {}, has({ subject: BEN, level: "edit" })), false);
  assert.equal(await ask({ level: "manage" }, {}, has({ subject: BEN, level: "edit" })), true, "more than before");
  assert.equal(await ask({}, {}, has({ subject: { kind: "person", id: "usr_zed" }, level: "edit" })), true, "somebody else has it");
  assert.equal(await ask({}, {}, has({ subject: BEN, level: "edit", source: "thread:t1" })), true, "what they have may end with that chat");
  assert.equal(await ask({}, {}, has({ subject: BEN, level: "edit", conditions: { until: 5 } })), true, "what they have ends");
  assert.equal(await ask({ reshare: true }, {}, has({ subject: BEN, level: "manage" })), true, "passing it on is new");
  assert.equal(await ask({ export: true }, {}, has({ subject: BEN, level: "manage" })), true, "copying it out is new");
  assert.equal(await ask({}, { principal: { kind: "person", id: "usr_anna" } as Seed["principal"] }), false, "a person is not asked about their own share");
});

test("what can not be read is never let through", async () => {
  await assert.rejects(ask({}));
});

test("the person it works for, and its own hold inside another action, ask nothing", async () => {
  assert.equal(await ask({ subject: { kind: "person", id: "usr_anna" } }), false);
  assert.equal(await ask({ subject: AGENT }, { callerCap: "files.create" }), false);
  assert.equal(await ask({ subject: AGENT }, {}, has()), true, "as its own call");
  assert.equal(await ask({ subject: { kind: "agent", id: "agt_2" } }, { callerCap: "files.create" }, has()), true, "another agent, inside the same action");
});

test("a Vault key asks whoever gets it", async () => {
  for (const type of ["vault_item", "vault_folder"])
    for (const subject of [BEN, { kind: "person", id: "usr_anna" }, AGENT])
      assert.equal(await ask({ resource: { type, id: "v1" }, subject }, { callerCap: "vault.share" }), true, `${type} ${subject.id}`);
});

test("the folder of a goal opens to its agents, not to people, and only from goals", async () => {
  const input = { subject: { kind: "agent", id: "agt_2" }, source: "goal:g1" };
  assert.equal(await ask(input, { callerModule: "goals" }), false);
  assert.equal(await ask({ ...input, subject: BEN }, { callerModule: "goals" }, has()), true);
  assert.equal(await ask({ ...input, resource: { type: "project", id: "prj_1" } }, { callerModule: "goals" }, has()), true, "anything but a folder");
  assert.equal(await ask(input, {}, has()), true, "an agent that writes the same source itself");
});

test("a helper for the chat's own project gets into it with no second question; another project, people, other callers and a Vault key still ask", async () => {
  const input = { resource: { type: "project", id: "prj_1" }, subject: { kind: "agent", id: "agt_2" }, level: "edit", source: "project:prj_1" };
  const by = { callerCap: "projects.teammates.create", callerModule: "projects", thread: "thr_1" };
  const chat = (scopeType: string, scopeId?: string, outside: string[] = []) => ({ "threads.get": { thread: { scopeType, scopeId } }, "gate.text.outside": { outside }, ...has() });
  const own = chat("project", "prj_1");
  assert.equal(await ask(input, by, own), false);
  assert.equal(await ask(input, by, chat("project", "prj_9")), true, "a chat in another project");
  assert.equal(await ask(input, by, chat("space")), true, "a chat in no project");
  assert.equal(await ask(input, by, chat("project", "prj_1", ["thr_1"])), true, "the chat read a stranger's words");
  assert.equal(await ask(input, { ...by, thread: undefined }, own), true, "no chat at all");
  assert.equal(await ask({ ...input, subject: BEN }, by, own), true, "a person");
  assert.equal(await ask({ ...input, source: undefined }, by, own), true, "not as a part of the project");
  assert.equal(await ask({ ...input, resource: { type: "vault_item", id: "v1" } }, by, own), true, "a Vault key");
  assert.equal(await ask(input, { ...by, callerModule: "notes" }, own), true, "another part of Vyre");
  assert.equal(await ask(input, { ...by, callerCap: "projects.members.set" }, own), true, "adding an agent that was there already");
  assert.equal(await ask(input, { thread: "thr_1" }, own), true, "an agent that writes the same source itself");
});

test("the folder of a record opens to whom the record is open to, and only from projects", async () => {
  const input = { source: "projfolder:rec_1", level: "edit" };
  const open = (level: string) => ({ "access.shares_of": { shares: [{ grant: { subject: BEN, level } }] }, ...has() });
  assert.equal(await ask(input, { callerModule: "projects" }, open("edit")), false);
  assert.equal(await ask(input, { callerModule: "projects" }, open("view")), true, "more than on the record");
  assert.equal(await ask(input, {}, open("edit")), true, "an agent that writes the same source itself");
});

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
const nested = async (input: unknown, seed: Partial<CtxSeed>): Promise<boolean> => {
  const inner = { applies: async () => ({ act: "access" }), park: async () => ({ taskId: "tsk_1" }), verify: () => false } as unknown as GateHook;
  return (await withGateNesting(inner).applies(capOf("access.share"), input, { space: "spc_1", principal: AGENT, ...seed } as CtxSeed)) !== null;
};

test("a yes to letting somebody in covers the share it makes, and nothing else", async () => {
  const OUTER = {
    "files.share": "files", "changesets.review_externally": "files", "skills.grant": "agents", "projects.members.set": "projects", "projects.teammates.create": "projects",
    "threads.agent.create": "chat", "threads.outside_agent.add": "chat", "threads.members.add": "chat", "threads.add_agent": "chat", "channels.members.add": "chat", "automations.set_owner": "automations",
  };
  for (const [callerCap, callerModule] of Object.entries(OUTER)) {
    const seed = { callerCap, callerModule, clearedActs: [clearKey(capOf(callerCap).gate)!] };
    assert.equal(await nested({ resource: FOLDER }, seed), false, callerCap);
    assert.equal(await nested({ resource: FOLDER }, { callerCap, callerModule }), true, `${callerCap}, nobody said yes`);
    assert.equal(await nested({ resource: FOLDER }, { ...seed, callerModule: "notes" }), true, `${callerCap}, from another part`);
    assert.equal(await nested({ resource: { type: "vault_item", id: "v1" } }, seed), true, `${callerCap}, a Vault key`);
  }
  assert.equal(await nested({ resource: FOLDER }, { callerCap: "tasks.create", callerModule: "tasks", clearedActs: ["authority:access"] }), true, "a step nobody listed");
});
