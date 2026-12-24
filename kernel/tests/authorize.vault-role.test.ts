// A role is what somebody holds for being in the company, so in the Vault it lets them use what is shared and never change it: a changed address sends the company key to another server.
// Changing takes Manage from a role (owner, admin), being the one who made it, or Edit given on the thing by name.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../src/authorize/index.ts";
import type { Level } from "../src/authorize/index.ts";

function space(): AccessSnapshot {
  const s = new AccessSnapshot();
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_owner", holds: 0 });
  for (const role of ["admin", "manager", "member", "temp"]) {
    const who = `usr_${role}`;
    s.putRole({ id: role, clearance: 3, perms: ["records.update"], name: role });
    s.putPrincipal({ id: who, kind: "person", status: "active", name: role });
    s.addPrincipalRole({ holder: who, role });
    s.putGrant({ id: `g_${role}`, subject_kind: "actor", subject_id: who, resource_type: "space", resource_id: "spc_1", level: role === "admin" ? "manage" : "edit", source: `role:${role}` });
  }
  s.putResource({ id: "vfd_team", type: "vault_folder", parent_id: "spc_1", label: 0, owner_id: "usr_owner", holds: 0 });
  s.putResource({ id: "vit_key", type: "vault_item", parent_id: "vfd_team", label: 0, owner_id: "usr_owner", holds: 0 });
  s.putResource({ id: "doc_1", type: "document", parent_id: "spc_1", label: 0, owner_id: "usr_owner", holds: 0 });
  return s;
}
const can = (s: AccessSnapshot, who: string, type: string, id: string, level: Level) =>
  authorize(s, { principal: who, action: { perm: null, level }, resource: { type, id }, now: 1_000 }).effect;

for (const who of ["usr_member", "usr_manager", "usr_temp"])
  test(`${who} may use a shared Vault folder and key and may not change them`, () => {
    const s = space();
    for (const [type, id] of [["vault_folder", "vfd_team"], ["vault_item", "vit_key"]] as const) {
      assert.equal(can(s, who, type, id, "use"), "allow");
      assert.equal(can(s, who, type, id, "view"), "allow");
      assert.equal(can(s, who, type, id, "edit"), "deny", `${type} edit`);
      assert.equal(can(s, who, type, id, "manage"), "deny");
    }
    assert.equal(can(s, who, "document", "doc_1", "edit"), "allow", "a role still edits what is not in the Vault");
  });

test("an admin, and a member given edit on the folder by name, may change it", () => {
  const s = space();
  assert.equal(can(s, "usr_admin", "vault_item", "vit_key", "edit"), "allow");
  s.putGrant({ id: "g_named", subject_kind: "actor", subject_id: "usr_member", resource_type: "vault_folder", resource_id: "vfd_team", level: "edit" });
  assert.equal(can(s, "usr_member", "vault_item", "vit_key", "edit"), "allow");
});

test("the company role's own grant, as a real server keeps it, gives use and not change", () => {
  const s = space();
  s.putRole({ id: "rol_member", clearance: 3, perms: ["records.update"], name: "Member" });
  s.putPrincipal({ id: "usr_new", kind: "person", status: "active", name: "New" });
  s.addPrincipalRole({ holder: "usr_new", role: "rol_member" });
  s.putGrant({ id: "g_rol", subject_kind: "role", subject_id: "rol_member", resource_type: "space", resource_id: "spc_1", level: "edit" });
  assert.equal(can(s, "usr_new", "vault_item", "vit_key", "use"), "allow");
  assert.equal(can(s, "usr_new", "vault_item", "vit_key", "edit"), "deny");
  s.putGrant({ id: "g_share", subject_kind: "role", subject_id: "rol_member", resource_type: "vault_folder", resource_id: "vfd_team", level: "edit" });
  assert.equal(can(s, "usr_new", "vault_item", "vit_key", "edit"), "allow", "a share that names the role is a share");
});
