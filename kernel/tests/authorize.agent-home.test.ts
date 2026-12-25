// A grant on an agent reaches the agent\x27s own folder, but never as full control, and never into an Assistant\x27s folder: that one stays shut even if a grant on the Assistant exists.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../src/authorize/index.ts";

function world(shut: boolean): AccessSnapshot {
  const s = new AccessSnapshot();
  s.putRole({ id: "rol_member", clearance: 1, perms: ["files.read"], name: "Member" });
  for (const id of ["usr_ada", "usr_bea"]) {
    s.putPrincipal({ id, kind: "person", status: "active", name: id });
    s.addPrincipalRole({ holder: id, role: "rol_member" });
  }
  s.putResource({ id: "spc", type: "space", parent_id: null, label: 0, owner_id: null, holds: 0 });
  s.putResource({ id: "agt_a", type: "agent", parent_id: "spc", label: 0, owner_id: "usr_ada", holds: 0 });
  s.putResource({
    id: "fld_a",
    type: "folder",
    parent_id: "spc",
    label: 0,
    owner_id: "usr_ada",
    holds: 0,
    agent_home: "agt_a",
    ...(shut ? { agent_shut: true } : {}),
  });
  s.putGrant({ id: "g1", subject_kind: "actor", subject_id: "usr_bea", resource_type: "agent", resource_id: "agt_a", level: "manage" });
  return s;
}

const ask = (s: AccessSnapshot, level: "view" | "edit" | "manage") =>
  authorize(s, { principal: "usr_bea", action: { perm: "files.read", level }, resource: { type: "folder", id: "fld_a" }, now: 1 })
    .effect;

test("being given an agent reaches its folder, never as full control", () => {
  assert.equal(ask(world(false), "edit"), "allow");
  assert.equal(ask(world(false), "manage"), "deny");
});

test("an Assistant\x27s folder stays shut even with a grant on the Assistant", () => {
  assert.equal(ask(world(true), "view"), "deny");
});

test("a private agent working for someone else can not change its own folder", () => {
  const s = world(false);
  s.putPrincipal({ id: "agt_a", kind: "agent", status: "active", name: "Chief" });
  s.addPrincipalRole({ holder: "agt_a", role: "rol_member" });
  s.setPrivate("agt_a", true);
  for (const id of ["agt_a", "usr_bea"])
    s.putGrant({ id: `g_${id}`, subject_kind: "actor", subject_id: id, resource_type: "folder", resource_id: "fld_a", level: "edit" });
  const write = (actingFor: string) =>
    authorize(s, { principal: "agt_a", actingFor, action: { perm: "files.read", level: "edit" }, resource: { type: "folder", id: "fld_a" }, now: 1 }).effect;
  s.putGrant({ id: "g_ada", subject_kind: "actor", subject_id: "usr_ada", resource_type: "folder", resource_id: "fld_a", level: "edit" });
  assert.equal(write("usr_ada"), "allow");
  assert.equal(write("usr_bea"), "deny");
});

test("a colleague's agent can not change a private agent's folder either, whatever a grant on the folder says", () => {
  const s = world(false);
  s.setPrivate("agt_a", true);
  s.putPrincipal({ id: "agt_other", kind: "agent", status: "active", name: "agt_other" });
  s.addPrincipalRole({ holder: "agt_other", role: "rol_member" });
  for (const [id, kind, who] of [["g2", "actor", "agt_other"], ["g3", "actor", "usr_bea"]] as const)
    s.putGrant({ id, subject_kind: kind, subject_id: who, resource_type: "folder", resource_id: "fld_a", level: "edit" });
  assert.equal(authorize(s, { principal: "agt_other", actingFor: "usr_bea", action: { perm: "files.read", level: "edit" }, resource: { type: "folder", id: "fld_a" }, now: 1 }).effect, "deny");
});
