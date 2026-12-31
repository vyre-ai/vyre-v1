// An agent uses only the keys it was given by name (29 Dec 2026). Its access to the whole Space, its role and a share with Everyone reach the rest of the work, never a shared key.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../src/authorize/index.ts";
import type { GrantRow, Level } from "../src/authorize/index.ts";

const NOW = 1_000;

/** A Space with two shared keys in one folder, a member, and two agents that each hold Edit on the whole Space, as every agent is born. */
function space(): AccessSnapshot {
  const s = new AccessSnapshot();
  s.putResource({ id: "spc", type: "space", parent_id: null, label: 0, owner_id: "usr_owner", holds: 0 });
  s.putRole({ id: "rol_member", clearance: 3, perms: ["records.read"], name: "Member" });
  s.putPrincipal({ id: "usr_owner", kind: "person", status: "active", name: "Owner" });
  s.putPrincipal({ id: "usr_mia", kind: "person", status: "active", name: "Mia" });
  s.addPrincipalRole({ holder: "usr_owner", role: "rol_member" });
  s.addPrincipalRole({ holder: "usr_mia", role: "rol_member" });
  give(s, "role", "rol_member", "space", "spc", "edit");
  for (const id of ["agt_old", "agt_new"]) {
    s.putPrincipal({ id, kind: "agent", owner: "usr_owner", status: "active", name: id });
    s.addPrincipalRole({ holder: id, role: "rol_member" });
    give(s, "actor", id, "space", "spc", "edit");
  }
  s.putResource({ id: "vfd_team", type: "vault_folder", parent_id: "spc", label: 0, owner_id: "usr_owner", holds: 0 });
  for (const id of ["vit_stripe", "vit_bank"])
    s.putResource({ id, type: "vault_item", parent_id: "vfd_team", label: 0, owner_id: "usr_owner", holds: 0 });
  s.putResource({ id: "doc_plan", type: "document", parent_id: "spc", label: 0, owner_id: "usr_owner", holds: 0 });
  return s;
}
function give(s: AccessSnapshot, kind: GrantRow["subject_kind"], who: string, type: string, id: string, level: Level): void {
  s.putGrant({ id: `g_${who}_${id}`, subject_kind: kind, subject_id: who, resource_type: type, resource_id: id, level });
}
const can = (s: AccessSnapshot, who: string, type: string, id: string, level: Level = "use", more: object = {}) =>
  authorize(s, {
    principal: who,
    ...(who.startsWith("agt_") ? { actingFor: "usr_mia" } : {}),
    action: { perm: null, level },
    resource: { type, id },
    now: NOW,
    ...more,
  }).effect;

test("a new agent has no shared key, and still reaches the rest of the Space", () => {
  const s = space();
  for (const level of ["use", "view", "edit"] as const) {
    assert.equal(can(s, "agt_new", "vault_item", "vit_stripe", level), "deny", `key ${level}`);
  }
  assert.equal(can(s, "agt_new", "document", "doc_plan"), "allow");
  assert.equal(can(s, "usr_mia", "vault_item", "vit_stripe"), "allow", "the person is not touched by this");
});

test("an agent given one key uses that key, not the one beside it, and no other agent gets it", () => {
  const s = space();
  give(s, "actor", "agt_old", "vault_item", "vit_stripe", "use");
  assert.equal(can(s, "agt_old", "vault_item", "vit_stripe"), "allow");
  assert.equal(can(s, "agt_old", "vault_item", "vit_stripe", "edit"), "deny", "using is not changing");
  assert.equal(can(s, "agt_old", "vault_item", "vit_bank"), "deny");
  assert.equal(can(s, "agt_new", "vault_item", "vit_stripe"), "deny");
});

test("an agent given a folder uses the keys in it", () => {
  const s = space();
  give(s, "actor", "agt_old", "vault_folder", "vfd_team", "use");
  assert.equal(can(s, "agt_old", "vault_item", "vit_bank"), "allow");
});

test("a key shared with Everyone or with a role is shared with people, not with agents", () => {
  const s = space();
  s.addMember({ group: "grp_everyone", member: "agt_new" });
  give(s, "group", "grp_everyone", "vault_folder", "vfd_team", "use");
  give(s, "role", "rol_member", "vault_item", "vit_stripe", "use");
  assert.equal(can(s, "agt_new", "vault_item", "vit_stripe"), "deny");
});

test("a group a person put the agent in carries its keys", () => {
  const s = space();
  s.addMember({ group: "grp_billing", member: "agt_old" });
  give(s, "group", "grp_billing", "vault_item", "vit_stripe", "use");
  assert.equal(can(s, "agt_old", "vault_item", "vit_stripe"), "allow");
  assert.equal(can(s, "agt_old", "vault_item", "vit_bank"), "deny");
});

test("the server opens a key for something the agent already may use, up to Use", () => {
  const s = space();
  assert.equal(can(s, "agt_new", "vault_item", "vit_stripe", "use", { serverTakes: true }), "allow");
  assert.equal(can(s, "agt_new", "vault_item", "vit_stripe", "edit", { serverTakes: true }), "deny");
});

test("a person's own Assistant uses the shared keys its person may use, only while it acts for that person", () => {
  const s = space();
  s.setPrivate("agt_new", true);
  s.setAssistant("agt_new", true);
  const forOwner = { actingFor: "usr_owner" };
  assert.equal(can(s, "agt_new", "vault_item", "vit_stripe", "use", forOwner), "allow");
  assert.equal(can(s, "agt_new", "vault_item", "vit_stripe", "edit", forOwner), "deny", "using is not changing");
  assert.equal(can(s, "agt_new", "vault_item", "vit_stripe", "use", { actingFor: "usr_mia" }), "deny", "not for someone else");
  assert.equal(can(s, "agt_new", "vault_item", "vit_stripe", "use", { actingFor: undefined }), "deny", "not for nobody");
  assert.equal(can(s, "agt_old", "vault_item", "vit_stripe", "use", forOwner), "deny", "their other agent is not their hands");
  s.setAssistant("agt_new", false);
  assert.equal(can(s, "agt_new", "vault_item", "vit_stripe", "use", forOwner), "deny", "no longer their Assistant");
});

test("a person's Assistant never uses a key its person may not", () => {
  const s = space();
  s.setPrivate("agt_new", true);
  s.setAssistant("agt_new", true);
  s.putResource({ id: "vfd_board", type: "vault_folder", parent_id: null, label: 0, owner_id: "usr_mia", holds: 0, home: "spc" });
  s.putResource({ id: "vit_payroll", type: "vault_item", parent_id: "vfd_board", label: 0, owner_id: "usr_mia", holds: 0 });
  give(s, "actor", "agt_new", "vault_item", "vit_payroll", "use");
  assert.equal(can(s, "agt_new", "vault_item", "vit_payroll", "use", { actingFor: "usr_owner" }), "deny");
});

test("an agent may put a new key in a folder it reaches, and that opens none of the keys there", () => {
  const s = space();
  assert.equal(can(s, "agt_new", "vault_folder", "vfd_team", "edit", { actingFor: "usr_owner" }), "allow");
  for (const level of ["use", "view", "edit"] as const)
    assert.equal(can(s, "agt_new", "vault_item", "vit_bank", level), "deny", level);
});
