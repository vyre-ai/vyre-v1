// A folder closed to "only people I add" keeps out its owner's agents too, until one is added by name. It has nothing above it any more, like Personal files, but it is not Personal.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../src/authorize/index.ts";

const NOW = 1_000;
type Level = "view" | "use" | "edit";

/** One person and their agent. `home` is set on a thing that was closed: where it came from. */
function world(type: "folder" | "calendar" | "automation" | "vault_folder", child: string, home?: string): AccessSnapshot {
  const s = new AccessSnapshot();
  s.putRole({ id: "rol_member", clearance: 3, perms: [], name: "Member" });
  s.putPrincipal({ id: "usr_mia", kind: "person", status: "active", name: "Mia" });
  s.putPrincipal({ id: "agt_mia", kind: "agent", status: "active", name: "Helper" });
  for (const holder of ["usr_mia", "agt_mia"]) s.addPrincipalRole({ holder, role: "rol_member" });
  s.putResource({ id: "spc", type: "space", parent_id: null, label: 0, owner_id: null, holds: 0 });
  s.putGrant({ id: "g_agent", subject_kind: "actor", subject_id: "agt_mia", resource_type: "space", resource_id: "spc", level: "edit" });
  s.putResource({ id: "top", type, parent_id: null, label: 0, owner_id: "usr_mia", holds: 0, ...(home ? { home } : {}) });
  s.putResource({ id: "inner", type: child, parent_id: "top", label: 0, owner_id: "usr_mia", holds: 0 });
  return s;
}
const may = (s: AccessSnapshot, type: string, id: string, level: Level, agent = true): boolean =>
  authorize(s, {
    principal: agent ? "agt_mia" : "usr_mia",
    ...(agent ? { actingFor: "usr_mia" } : {}),
    action: { perm: null, level },
    resource: { type, id },
    now: NOW,
  }).effect === "allow";

const KINDS = [["folder", "file"], ["calendar", "event"], ["automation", "run"], ["vault_folder", "vault_item"]] as const;

for (const [type, child] of KINDS) {
  test(`a closed ${type}: its owner's agent is out, the owner is in`, () => {
    const s = world(type, child, "spc");
    for (const level of ["view", "use", "edit"] as const) {
      assert.equal(may(s, type, "top", level), false, `the ${type} itself, ${level}`);
      assert.equal(may(s, child, "inner", level), false, `the ${child} in it, ${level}`);
      assert.equal(may(s, type, "top", level, false), true, `owner, ${level}`);
    }
  });

  test(`a Personal ${type} stays open to its person's agent`, () => {
    const s = world(type, child);
    assert.equal(may(s, type, "top", "use"), true);
    // a key is the one thing that has to be given, also when the folder around it is open
    assert.equal(may(s, child, "inner", "use"), child !== "vault_item");
  });
}

test("making something in a closed folder is refused too", () => {
  const ask = (s: AccessSnapshot): string =>
    authorize(s, { principal: "agt_mia", actingFor: "usr_mia", action: { perm: null, level: "edit" }, resource: { type: "file", id: null, parent: "top" }, now: NOW }).effect;
  assert.equal(ask(world("folder", "file")), "allow");
  assert.equal(ask(world("folder", "file", "spc")), "deny");
});

test("an agent added by name gets in, at the level it was given", () => {
  const s = world("folder", "file", "spc");
  s.putGrant({ id: "g_named", subject_kind: "actor", subject_id: "agt_mia", resource_type: "folder", resource_id: "top", level: "use" });
  assert.deepEqual([may(s, "file", "inner", "use"), may(s, "file", "inner", "edit")], [true, false]);
});
