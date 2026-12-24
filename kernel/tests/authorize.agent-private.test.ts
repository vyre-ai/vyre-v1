// An agent a person keeps to themselves, or gave to some people, is not there for an admin or the Space's owner. One everybody may use is still theirs to manage.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../src/authorize/index.ts";
import type { GrantRow } from "../src/authorize/types.ts";

const NOW = 1_000;
type To = Pick<GrantRow, "subject_kind" | "subject_id"> & Partial<GrantRow>;

function world(given: readonly To[] = []): AccessSnapshot {
  const s = new AccessSnapshot();
  for (const [id, name, level] of [["rol_owner", "Owner", "manage"], ["rol_admin", "Admin", "manage"], ["rol_member", "Member", "edit"]] as const) {
    s.putRole({ id, clearance: 3, perms: ["records.read"], name });
    s.putGrant({ id: `g_${id}`, subject_kind: "role", subject_id: id, resource_type: "space", resource_id: "spc", level });
  }
  for (const [id, role] of [["usr_boss", "rol_owner"], ["usr_adam", "rol_admin"], ["usr_mia", "rol_member"], ["usr_sana", "rol_member"]] as const) {
    s.putPrincipal({ id, kind: "person", status: "active", name: id });
    s.addPrincipalRole({ holder: id, role });
    s.addMember({ group: "grp_everyone", member: id });
  }
  s.putResource({ id: "spc", type: "space", parent_id: null, label: 0, owner_id: "usr_boss", holds: 0 });
  s.putResource({ id: "agt_mia", type: "agent", parent_id: "spc", label: 0, owner_id: "usr_mia", holds: 0 });
  s.putResource({ id: "run_mia", type: "run", parent_id: "agt_mia", label: 0, owner_id: "usr_mia", holds: 0 });
  // the first owner of a Space holds it in their own name too, and every agent holds its own grant on it
  s.putGrant({ id: "g_boot", subject_kind: "actor", subject_id: "usr_boss", resource_type: "space", resource_id: "spc", level: "manage" });
  given.forEach((g, i) => s.putGrant({ id: `g_${i}`, resource_type: "agent", resource_id: "agt_mia", level: "use", ...g }));
  return s;
}
const may = (s: AccessSnapshot, principal: string, level: "view" | "manage", id = "agt_mia"): boolean =>
  authorize(s, { principal, action: { perm: null, level }, resource: { type: id === "agt_mia" ? "agent" : "run", id }, now: NOW }).effect === "allow";
const everyone: To = { subject_kind: "group", subject_id: "grp_everyone" };

test("an agent kept to oneself, and what is in it, is closed to the owner of the Space, an admin and a colleague", () => {
  const s = world();
  for (const who of ["usr_boss", "usr_adam", "usr_sana"])
    for (const id of ["agt_mia", "run_mia"]) assert.equal(may(s, who, "view", id), false, `${who} ${id}`);
  assert.equal(may(s, "usr_mia", "manage"), true);
});

test("an agent given to one colleague is open to that colleague, not to an admin", () => {
  const s = world([{ subject_kind: "actor", subject_id: "usr_sana" }]);
  assert.equal(may(s, "usr_sana", "view"), true);
  for (const who of ["usr_boss", "usr_adam"]) assert.equal(may(s, who, "view"), false, who);
});

test("an agent everybody may use is managed by the owner of the Space and an admin, and only used by a colleague", () => {
  const s = world([everyone]);
  for (const who of ["usr_boss", "usr_adam"]) assert.equal(may(s, who, "manage"), true, who);
  assert.deepEqual([may(s, "usr_sana", "view"), may(s, "usr_sana", "manage")], [true, false]);
});

test("an agent given to the Member role by hand is the team's as well; the role that Only people added leaves on a thing is not", () => {
  const members: To = { subject_kind: "role", subject_id: "rol_member" };
  for (const who of ["usr_boss", "usr_adam"]) {
    assert.equal(may(world([members]), who, "manage"), true, who);
    assert.equal(may(world([{ ...members, source: "audience" }]), who, "view"), false, who);
    assert.equal(may(world([{ ...members, expires_at: NOW - 1 }]), who, "view"), false, who);
  }
});

test("when the time of an agent's sharing with everybody is over, admins lose it too", () => {
  assert.equal(may(world([{ ...everyone, expires_at: NOW - 1 }]), "usr_adam", "view"), false);
});

test("the admin role that Only people added leaves on a thing does not open an agent; the role given it by hand does", () => {
  const role: To = { subject_kind: "role", subject_id: "rol_admin", level: "manage" };
  assert.equal(may(world([{ ...role, source: "audience" }]), "usr_adam", "view"), false);
  assert.equal(may(world([role]), "usr_adam", "view"), true);
});

test("an automation, a form or a site that may see the Space does not see a private agent, its owner's own included", () => {
  const services = ["svc_0123456789abcdef0123456789abcdef", "svc_form_x1", "svc_site_ab"];
  const seen = (given: readonly To[]): boolean[] => {
    const s = world(given);
    return services.map((id) => {
      s.putPrincipal({ id, kind: "svc", owner: "usr_mia", status: "active", name: id });
      s.addPrincipalRole({ holder: id, role: "rol_member" });
      s.putGrant({ id: `g_${id}`, subject_kind: "actor", subject_id: id, resource_type: "space", resource_id: "spc", level: "view" });
      return may(s, id, "view");
    });
  };
  assert.deepEqual(seen([]), [false, false, false]);
  assert.deepEqual(seen([everyone]), [true, true, true]);
});
