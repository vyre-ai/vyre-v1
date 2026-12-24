// Invoke.decide: whether a result read in one person's turn may be shown in another's (agent/src/engine/loop.ts screenFor), asked without making the call. Yes only when the other
// person would have got the same answer: a capability marked as the same for every reader (host/src/same-for-readers.ts), reading one resolved resource, allowed outright by the
// same step 5 a call goes through. No handler, no audit row, no commit. Authorize is the real kernel function over a real access snapshot.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, createRateLimiter, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, InvokeDeps } from "../src/invoke.ts";
import { SAME_FOR_ANY_READER } from "../src/same-for-readers.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const base = {
  v: 1,
  summary: "s",
  input: { type: "object" },
  output: { type: "object" },
  errors: [],
  permission: null,
  level: "view",
  risk: "low",
  emits: [],
  idempotency: "natural",
  surfaces: {},
  examples: [],
  effects: "read",
};
// a marked single-resource read (the name carries the mark); a list over the Space that the handler narrows; a record read whose fields are hidden per reader; a write
const one = { ...base, name: "forms.get", resource: { type: "form", id: "/formId" } } as unknown as CapabilityDef;
const list = { ...base, name: "forms.list", level: "member", resource: { type: "space" } } as unknown as CapabilityDef;
const unmarked = { ...base, name: "forms.submissions", resource: { type: "form", id: "/formId" } } as unknown as CapabilityDef;
const record = { ...base, name: "records.get", resource: { type: "record", id: "/recordId" } } as unknown as CapabilityDef;
// a search on a folder (a concrete resource, level view, so neither the 'member' nor the Space rule catches it): only the mark keeps it out
const search = { ...base, name: "forms.search", resource: { type: "form", id: "/formId" } } as unknown as CapabilityDef;
const write = { ...base, name: "forms.update", effects: "write", level: "edit", resource: { type: "form", id: "/formId" } } as unknown as CapabilityDef;

function rig(o: { hide?: boolean } = {}) {
  const s = new AccessSnapshot();
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: null, holds: 0 });
  for (const [id, type] of [["frm_ana", "form"], ["frm_both", "form"], ["rec_1", "record"]] as const)
    s.putResource({ id, type, parent_id: "spc_1", label: 0, owner_id: null, holds: 0 });
  s.putRole({ id: "member", clearance: 2, perms: [], name: "Member" });
  for (const id of ["usr_ana", "usr_ben"]) {
    s.putPrincipal({ id, kind: "person", status: "active", name: id });
    s.addPrincipalRole({ holder: id, role: "member" });
  }
  s.putPrincipal({ id: "agt_1", kind: "agent", status: "active", name: "Intake" });
  s.addPrincipalRole({ holder: "agt_1", role: "member" });
  const grant = (id: string, who: string, type: string, res: string, level = "manage") =>
    s.putGrant({ id, subject_kind: "actor", subject_id: who, resource_type: type, resource_id: res, level } as never);
  grant("g_ana", "usr_ana", "form", "frm_ana");
  for (const who of ["usr_ana", "usr_ben"]) {
    grant(`g_${who}_both`, who, "form", "frm_both");
    grant(`g_${who}_rec`, who, "record", "rec_1");
  }
  for (const r of ["frm_ana", "frm_both"]) grant(`g_agent_${r}`, "agt_1", "form", r);
  grant("g_agent_rec", "agt_1", "record", "rec_1");
  const did = { handler: 0, audit: 0, commit: 0, facts: 0 };
  const deps: InvokeDeps = {
    caps: indexCapabilities([one, list, unmarked, record, search, write]),
    validateInput: () => [],
    authorize: (req) => {
      const d = authorize(s, req);
      // a grant that hides a field from this reader: the kernel's scope carries it and the handler applies it
      return o.hide && d.effect === "allow" && d.scope ? { ...d, scope: { ...d.scope, hiddenFields: ["salary"] } } : d;
    },
    membership: () => true,
    // the record read's facts: what step 5 adds for a scoped record read, on both paths
    recordAccess: {
      facts: async (_c: string, _i: unknown, req: unknown) => {
        did.facts += 1;
        return req;
      },
    } as never,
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

test("the mark is set on forms.get only, each entry checked by hand", () => {
  assert.deepEqual([...SAME_FOR_ANY_READER], ["forms.get"]);
});

test("a single resource both may read is shown; one only Ana may read is not; no call, audit row or commit is made", async () => {
  const { invoke, did } = rig();
  assert.equal(await invoke.decide!("forms.get", { formId: "frm_both" }, asAgentFor("usr_ben")), true);
  assert.equal(await invoke.decide!("forms.get", { formId: "frm_ana" }, asAgentFor("usr_ben")), false);
  assert.equal(await invoke.decide!("forms.get", { formId: "frm_ana" }, asAgentFor("usr_ana")), true);
  assert.deepEqual([did.handler, did.audit, did.commit], [0, 0, 0]);
});

test("Ana's list result is not shown to Ben: a level 'member' read the handler narrows is a no, though the kernel lets Ben call it", async () => {
  const { invoke } = rig();
  assert.equal((await invoke("forms.list", {}, asAgentFor("usr_ben"))).status, "ok", "Ben may call the list himself");
  assert.equal(await invoke.decide!("forms.list", {}, asAgentFor("usr_ben")), false);
});

test("a record read whose fields are hidden per reader is not shown, though both may read the record", async () => {
  const { invoke, did } = rig();
  assert.equal(await invoke.decide!("records.get", { type: "lead", recordId: "rec_1" }, asAgentFor("usr_ben")), false);
  assert.equal(did.facts, 0, "refused before step 5 runs");
});

test("an unmarked read, a write, an unknown capability and a target that cannot be resolved are a no", async () => {
  const { invoke, did } = rig();
  assert.equal(await invoke.decide!("forms.submissions", { formId: "frm_both" }, asAgentFor("usr_ben")), false);
  assert.equal(await invoke.decide!("forms.update", { formId: "frm_both" }, asAgentFor("usr_ana")), false);
  assert.equal(await invoke.decide!("forms.nothing", {}, asAgentFor("usr_ana")), false);
  assert.equal(await invoke.decide!("forms.get", {}, asAgentFor("usr_ana")), false);
  assert.deepEqual([did.handler, did.audit, did.commit], [0, 0, 0]);
});

test("a grant given or taken away is the answer at the next question", async () => {
  const { invoke, s, grant } = rig();
  const ask = () => invoke.decide!("forms.get", { formId: "frm_ana" }, asAgentFor("usr_ben"));
  assert.equal(await ask(), false);
  grant("g_ben_ana", "usr_ben", "form", "frm_ana", "view");
  assert.equal(await ask(), true, "given");
  s.revokeGrant("g_ben_ana");
  assert.equal(await ask(), false, "taken away");
});

test("one path: decide agrees with the call itself on a marked read, for each person and target", async () => {
  const { invoke } = rig();
  for (const [person, form] of [["usr_ana", "frm_ana"], ["usr_ben", "frm_ana"], ["usr_ben", "frm_both"]] as const) {
    const yes = await invoke.decide!("forms.get", { formId: form }, asAgentFor(person));
    const ran = await invoke("forms.get", { formId: form }, asAgentFor(person)).then(
      (r) => r.status === "ok",
      () => false,
    );
    assert.equal(yes, ran, `${person} on ${form}`);
  }
});

test("an allow whose scope hides a field from the reader is a no: the handler would have answered Ben with less", async () => {
  const { invoke } = rig({ hide: true });
  assert.equal(await invoke.decide!("forms.get", { formId: "frm_both" }, asAgentFor("usr_ben")), false);
});

test("a list or a search is a no from decide even for a member who may call it: Ana's results never stand for Ben's", async () => {
  const { invoke } = rig();
  for (const [cap, input] of [["forms.list", {}], ["forms.search", { formId: "frm_both", query: "lease" }]] as const) {
    assert.equal((await invoke(cap, input, asAgentFor("usr_ben"))).status, "ok", `Ben, a member, may call ${cap} himself`);
    assert.equal(await invoke.decide!(cap, input, asAgentFor("usr_ben")), false, cap);
    assert.equal(await invoke.decide!(cap, input, asAgentFor("usr_ana")), false, `${cap}, even for the person who read it`);
  }
});
