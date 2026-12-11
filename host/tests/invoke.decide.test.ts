// Invoke.decide: the access question of a call, asked without making it. A shared session log (agent/src/engine/loop.ts screenFor) asks it to decide whether a result read in one
// person's turn may be shown in another's. It runs resolve and authorize only: no handler, no audit row, no commit, no rate limit. Authorize is the real kernel function over a
// real access snapshot, so a grant given or taken away is the answer at the next question.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, createRateLimiter, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, InvokeDeps } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const base = {
  v: 1,
  summary: "s",
  input: { type: "object" },
  output: { type: "object" },
  errors: [],
  resource: { type: "folder", id: "/folderId" },
  permission: null,
  level: "view",
  risk: "low",
  emits: [],
  idempotency: "natural",
  surfaces: {},
  examples: [],
};
const read = { ...base, name: "example.list", effects: "read" } as unknown as CapabilityDef;
const write = { ...base, name: "example.rename", effects: "write", level: "edit" } as unknown as CapabilityDef;

function rig() {
  const s = new AccessSnapshot();
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: null, holds: 0 });
  for (const f of ["fld_ana", "fld_open"]) s.putResource({ id: f, type: "folder", parent_id: "spc_1", label: 0, owner_id: null, holds: 0 });
  for (const id of ["usr_ana", "usr_ben"]) s.putPrincipal({ id, kind: "person", status: "active", name: id });
  s.putPrincipal({ id: "agt_1", kind: "agent", status: "active", name: "Intake" });
  const grant = (id: string, who: string, folder: string, level = "manage") =>
    s.putGrant({ id, subject_kind: "actor", subject_id: who, resource_type: "folder", resource_id: folder, level } as never);
  grant("g_ana", "usr_ana", "fld_ana");
  grant("g_ana_open", "usr_ana", "fld_open");
  grant("g_ben_open", "usr_ben", "fld_open");
  grant("g_agent_ana", "agt_1", "fld_ana");
  grant("g_agent_open", "agt_1", "fld_open");
  const did = { handler: 0, audit: 0, commit: 0 };
  const deps: InvokeDeps = {
    caps: indexCapabilities([read, write]),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: () => async () => {
      did.handler += 1;
      return { ok: true };
    },
    commit: async (b) => {
      did.commit += 1;
      return b.events.map((e, i) => ({ ...e, seq: i + 1 }));
    },
    audit: () => {
      did.audit += 1;
    },
    idem: { once: async (_p: string, _c: string, _k: string, _i: unknown, run: () => Promise<unknown>) => run() } as never,
    rate: createRateLimiter(),
    log: { debug() {}, info() {}, warn() {}, error() {} },
    now: () => 1_000,
  };
  return { invoke: createInvoke(deps), s, did, grant };
}
const asAgentFor = (person: string): CtxSeed => ({ space: "spc_1", principal: { kind: "agent", id: "agt_1" }, actingFor: person });

test("decide answers the access question for a read and makes no call, no audit row and no commit", async () => {
  const { invoke, did } = rig();
  assert.equal(await invoke.decide!("example.list", { folderId: "fld_ana" }, asAgentFor("usr_ana")), true);
  assert.equal(await invoke.decide!("example.list", { folderId: "fld_ana" }, asAgentFor("usr_ben")), false, "Ana's folder is not Ben's");
  assert.equal(await invoke.decide!("example.list", { folderId: "fld_open" }, asAgentFor("usr_ben")), true);
  assert.deepEqual(did, { handler: 0, audit: 0, commit: 0 });
});

test("decide says no to anything that is not a read, to a capability it does not know and to a target it cannot resolve", async () => {
  const { invoke, did } = rig();
  assert.equal(await invoke.decide!("example.rename", { folderId: "fld_open" }, asAgentFor("usr_ana")), false);
  assert.equal(await invoke.decide!("example.nothing", {}, asAgentFor("usr_ana")), false);
  assert.equal(await invoke.decide!("example.list", {}, asAgentFor("usr_ana")), false);
  assert.deepEqual(did, { handler: 0, audit: 0, commit: 0 });
});

test("a grant given or taken away is the answer at the next question", async () => {
  const { invoke, s, grant } = rig();
  const ask = () => invoke.decide!("example.list", { folderId: "fld_ana" }, asAgentFor("usr_ben"));
  assert.equal(await ask(), false);
  grant("g_ben_ana", "usr_ben", "fld_ana", "view");
  assert.equal(await ask(), true, "given");
  s.revokeGrant("g_ben_ana");
  assert.equal(await ask(), false, "taken away");
});

test("decide agrees with the call itself: what it allows runs, what it refuses is refused", async () => {
  const { invoke } = rig();
  for (const [person, folder] of [["usr_ana", "fld_ana"], ["usr_ben", "fld_ana"], ["usr_ben", "fld_open"]] as const) {
    const yes = await invoke.decide!("example.list", { folderId: folder }, asAgentFor(person));
    const ran = await invoke("example.list", { folderId: folder }, asAgentFor(person)).then(
      (r) => r.status === "ok",
      () => false,
    );
    assert.equal(yes, ran, `${person} on ${folder}`);
  }
});
