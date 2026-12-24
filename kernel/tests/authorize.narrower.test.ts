// H1 (DESIGN-threads-data.md), KERNEL law 2: a child can only narrow. A grant on a thread may carry `narrower: { only }`; what a person reaches through the project they must also be in `only` to reach in
// the thread (and in what is in it). It never adds access, never widens past the project, and removing it gives the project's reach back.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize, evalPred, scopeFor } from "../src/authorize/index.ts";
import type { GrantRow } from "../src/authorize/index.ts";

const NOW = 1_000;
const LEAD = "usr_lead";
const ANA = "usr_ana";
const BOB = "usr_bob";
const CY = "usr_cy";
const BOSS = "usr_boss";

function world(): AccessSnapshot {
  const s = new AccessSnapshot();
  s.putRole({ id: "rol_owner", clearance: 3, perms: ["records.read"], name: "Owner" });
  s.putRole({ id: "rol_member", clearance: 2, perms: ["records.read"], name: "Member" });
  const person = (id: string, role: string) => {
    s.putPrincipal({ id, kind: "person", status: "active", name: id });
    s.addPrincipalRole({ holder: id, role });
  };
  person(BOSS, "rol_owner");
  for (const p of [LEAD, ANA, BOB, CY]) person(p, "rol_member");
  s.putPrincipal({ id: "agt_x", kind: "agent", owner: LEAD, status: "active", name: "X" });
  s.putResource({ id: "spc", type: "space", parent_id: null, label: 0, owner_id: BOSS, holds: 0 });
  s.putResource({ id: "prj", type: "project", parent_id: "spc", label: 0, owner_id: LEAD, holds: 0 });
  s.putResource({ id: "thr", type: "thread", parent_id: "prj", label: 0, owner_id: LEAD, holds: 0 });
  s.putResource({ id: "thr_other", type: "thread", parent_id: "prj", label: 0, owner_id: LEAD, holds: 0 });
  s.putResource({ id: "msg", type: "message", parent_id: "thr", label: 0, owner_id: ANA, holds: 0 });
  const g = (id: string, who: string, level: GrantRow["level"], type = "project", rid: string | null = "prj") =>
    s.putGrant({ id, subject_kind: "actor", subject_id: who, resource_type: type, resource_id: rid, level });
  for (const p of [LEAD, ANA, BOB]) g(`g_${p}`, p, "edit");
  g("g_agent", "agt_x", "edit");
  return s;
}
const NARROW: GrantRow = {
  id: "g_narrow",
  subject_kind: "group",
  subject_id: "grp_everyone",
  resource_type: "thread",
  resource_id: "thr",
  level: "view",
  conditions: { narrower: { only: [ANA] } },
};
const ask = (s: AccessSnapshot, who: string, id = "thr", actingFor?: string, level: "view" | "edit" = "view") =>
  authorize(s, { principal: who, ...(actingFor ? { actingFor } : {}), action: { perm: null, level }, resource: { type: id === "msg" ? "message" : "thread", id }, now: NOW }).effect;

test("inherited allow: without a narrowing every project member reaches the thread", () => {
  const s = world();
  for (const p of [LEAD, ANA, BOB]) assert.equal(ask(s, p), "allow", p);
  assert.equal(ask(s, CY), "deny", "a person with no grant on the project never did");
});

test("with a narrowing, a project member who is not in `only` is refused, and the person in `only` and the thread's owner are not", () => {
  const s = world();
  s.putGrant(NARROW);
  assert.equal(ask(s, ANA), "allow");
  assert.equal(ask(s, LEAD), "allow", "the owner of the thread stays in");
  assert.equal(ask(s, BOB), "deny");
  assert.equal(ask(s, BOB, "thr", undefined, "edit"), "deny");
  assert.equal(ask(s, BOB, "thr_other"), "allow", "another thread in the project is not narrowed");
});

test("it reaches what is inside the thread too", () => {
  const s = world();
  s.putGrant(NARROW);
  assert.equal(ask(s, ANA, "msg"), "allow");
  assert.equal(ask(s, BOB, "msg"), "deny");
});

test("it never adds: a person in `only` with no grant above still has none, and a narrowing is not a grant to anyone", () => {
  const s = world();
  s.putGrant({ ...NARROW, conditions: { narrower: { only: [ANA, CY] } } });
  assert.equal(ask(s, CY), "deny", "named in only, but the project never gave Cy anything");
  const tw = { ...NARROW, id: "g_n2", resource_id: null } as GrantRow;
  s.putGrant(tw);
  assert.equal(ask(s, CY), "deny", "a narrowing with no resource narrows nothing and grants nothing");
});

test("Manage on the project is not an override", () => {
  const s = world();
  s.putGrant({ id: "g_bob_manage", subject_kind: "actor", subject_id: BOB, resource_type: "project", resource_id: "prj", level: "manage" });
  s.putGrant(NARROW);
  assert.equal(ask(s, BOB, "thr", undefined, "view"), "deny");
});

test("an agent is refused when the person it acts for is outside the narrowing, and allowed when they are inside", () => {
  const s = world();
  s.putGrant(NARROW);
  assert.equal(ask(s, "agt_x", "thr", BOB), "deny");
  assert.equal(ask(s, "agt_x", "thr", ANA), "allow");
  assert.equal(ask(s, "agt_x", "msg", BOB), "deny");
});

test("two narrowings on the way down intersect, and they can only remove", () => {
  const s = world();
  s.putGrant({ ...NARROW, conditions: { narrower: { only: [ANA, BOB] } } });
  s.putGrant({ id: "g_n_msg", subject_kind: "group", subject_id: "grp_everyone", resource_type: "message", resource_id: "msg", level: "view", conditions: { narrower: { only: [ANA] } } });
  assert.equal(ask(s, BOB), "allow", "in the thread's set");
  assert.equal(ask(s, BOB, "msg"), "deny", "not in the message's set");
  assert.equal(ask(s, ANA, "msg"), "allow");
});

test("removing the narrowing gives the project's reach back", () => {
  const s = world();
  s.putGrant(NARROW);
  assert.equal(ask(s, BOB), "deny");
  s.revokeGrant("g_narrow");
  assert.equal(ask(s, BOB), "allow");
  assert.equal(ask(s, BOB, "msg"), "allow");
});

test("a narrowing on a project (which has a parent) narrows what is in it, and a narrowing on a thing with no parent narrows nothing", () => {
  const s = world();
  s.putGrant({ ...NARROW, id: "g_root", resource_id: "prj", resource_type: "project", conditions: { narrower: { only: [ANA] } } });
  assert.equal(ask(s, BOB, "thr"), "deny", "prj has a parent (the space), so this one narrows the project and everything in it");
  const t = world();
  t.putGrant({ ...NARROW, id: "g_top", resource_id: "spc", resource_type: "space", conditions: { narrower: { only: [ANA] } } });
  assert.equal(ask(t, BOB, "thr"), "allow", "the space has no parent: nothing inherited to narrow");
});

test("lists agree with checks: the predicate for threads leaves out what a narrowing keeps this person out of", () => {
  const s = world();
  s.putGrant(NARROW);
  const row = (id: string, owner: string | null) => ({ id, owner_id: owner, label: 0, holds: 0 });
  const forBob = scopeFor(s, { principal: BOB, entityType: "thread", level: "view", now: NOW }).predicate;
  const forAna = scopeFor(s, { principal: ANA, entityType: "thread", level: "view", now: NOW }).predicate;
  assert.equal(evalPred(forBob, row("thr", LEAD)), false);
  assert.equal(evalPred(forBob, row("thr_other", LEAD)), true);
  assert.equal(evalPred(forAna, row("thr", LEAD)), true);
});

test("a snapshot rebuilt from the same rows in another order gives the same answers", () => {
  const a = world();
  a.putGrant(NARROW);
  const b = new AccessSnapshot();
  const w = world();
  // the same principals, roles, resources and grants, put in the opposite order, the narrowing first
  b.putGrant(NARROW);
  for (const id of ["msg", "thr_other", "thr", "prj", "spc"]) {
    const r = (w as unknown as { resources: Map<string, never> }).resources.get(id)!;
    b.putResource(r);
  }
  for (const [id, row] of [...(w as unknown as { grants: Map<string, GrantRow> }).grants].reverse()) b.putGrant({ ...row, id });
  for (const [id, row] of (w as unknown as { principals: Map<string, never> }).principals) b.putPrincipal(row);
  for (const [id, row] of (w as unknown as { roles: Map<string, never> }).roles) b.putRole(row);
  for (const [holder, roles] of (w as unknown as { holderRoles: Map<string, string[]> }).holderRoles) for (const r of roles) b.addPrincipalRole({ holder, role: r });
  for (const who of [LEAD, ANA, BOB, CY, "agt_x"])
    for (const id of ["thr", "thr_other", "msg"]) assert.equal(ask(b, who, id, who === "agt_x" ? BOB : undefined), ask(a, who, id, who === "agt_x" ? BOB : undefined), `${who} on ${id}`);
});

test("a visitor with no owner is outside every narrowing, though a grant above lets it into the project", () => {
  const s = world();
  s.putPrincipal({ id: "act_anon", kind: "actor" as never, status: "active", name: "visitor" });
  s.putGrant({ id: "g_visitor", subject_kind: "actor", subject_id: "act_anon", resource_type: "project", resource_id: "prj", level: "edit" });
  assert.equal(ask(s, "act_anon"), "allow", "before any narrowing the project's grant reaches the thread");
  s.putGrant(NARROW);
  assert.equal(ask(s, "act_anon"), "deny", "no `only` can name a visitor");
  assert.equal(ask(s, "act_anon", "msg"), "deny");
  s.revokeGrant("g_narrow");
  assert.equal(ask(s, "act_anon"), "allow");
});
