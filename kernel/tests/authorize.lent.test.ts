// The folder a person started a chat in is lent to that chat\x27s agent (Req.lent): it reads and saves there with no grant of its own, and never gets past the person, its own clearance, or the folder.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../src/authorize/index.ts";

type Level = "view" | "use" | "edit" | "manage";

function world(): AccessSnapshot {
  const s = new AccessSnapshot();
  s.putRole({ id: "rol_member", clearance: 1, perms: [], name: "Member" });
  s.putRole({ id: "rol_high", clearance: 3, perms: [], name: "High" });
  s.putRole({ id: "rol_low", clearance: 0, perms: [], name: "Low" });
  for (const [id, kind, role] of [["usr_ada", "person", "rol_high"], ["usr_bea", "person", "rol_member"], ["agt_cy", "agent", "rol_member"], ["agt_low", "agent", "rol_low"], ["agt_helper", "agent", "rol_member"]] as const) {
    s.putPrincipal({ id, kind, status: "active", name: id });
    s.addPrincipalRole({ holder: id, role });
  }
  const put = (id: string, type: string, parent_id: string | null, more: Record<string, unknown> = {}): void =>
    s.putResource({ id, type, parent_id, label: 0, owner_id: null, holds: 0, ...more });
  put("spc", "space", null);
  put("fld_work", "folder", "spc", { owner_id: "usr_ada" });
  put("fil_in", "file", "fld_work");
  put("fld_sub", "folder", "fld_work");
  put("fil_secret", "file", "fld_work", { label: 2 });
  put("fld_home", "folder", "fld_work", { agent_home: "agt_other", owner_id: "usr_ada" });
  put("fld_else", "folder", "spc", { owner_id: "usr_ada" });
  put("fil_else", "file", "fld_else");
  put("rec_in", "record", "fld_work");
  put("mbx_ada", "mailbox", "spc", { owner_id: "usr_ada", label: 2 });
  s.putGrant({ id: "g_ada", subject_kind: "actor", subject_id: "usr_ada", resource_type: "folder", resource_id: "spc", level: "manage" });
  return s;
}

const ask = (s: AccessSnapshot, resource: { type: string; id: string | null; parent?: string }, level: Level, more: { principal?: string; actingFor?: string; lent?: string | undefined } = {}) =>
  authorize(s, { principal: "agt_cy", actingFor: "usr_ada", lent: "fld_work", action: { perm: null, level }, resource, now: 1, ...more });
const file = (id: string) => ({ type: "file", id });
const folder = (id: string) => ({ type: "folder", id });
const fresh = (parent: string) => ({ type: "file", id: null, parent });

test("in the lent folder the agent looks, reads and saves with no grant of its own", () => {
  const s = world();
  assert.equal(ask(s, folder("fld_work"), "view").effect, "allow");
  assert.equal(ask(s, file("fil_in"), "view").effect, "allow");
  assert.equal(ask(s, file("fil_in"), "edit").effect, "allow");
  assert.equal(ask(s, fresh("fld_work"), "edit").effect, "allow");
  assert.equal(ask(s, fresh("fld_sub"), "edit").effect, "allow");
});

test("nothing is lent outside the folder, without the lending, or to share and manage", () => {
  const s = world();
  assert.equal(ask(s, file("fil_else"), "view").effect, "deny");
  assert.equal(ask(s, fresh("fld_else"), "edit").effect, "deny");
  assert.equal(ask(s, file("fil_in"), "view", { lent: undefined }).effect, "deny");
  assert.equal(ask(s, file("fil_in"), "manage").effect, "deny");
  // only files and folders: whatever else hangs under a folder is not lent
  assert.equal(ask(s, { type: "record", id: "rec_in" }, "view").effect, "deny");
});

test("never past the person asking, and never more than Edit", () => {
  const s = world();
  assert.equal(ask(s, file("fil_in"), "view", { actingFor: "usr_bea" }).effect, "deny");
  assert.equal(ask(s, file("fil_in"), "view").scope!.level, "edit");
});

test("never above the agent\x27s own clearance, in a lent folder or a mailbox it sends from", () => {
  const s = world();
  assert.equal(ask(s, file("fil_secret"), "view").effect, "deny");
  assert.equal(ask(s, file("fil_in"), "view", { principal: "agt_low" }).scope!.labelCeiling, 0);
  assert.equal(ask(s, { type: "mailbox", id: "mbx_ada" }, "use").effect, "deny");
});

test("the folder itself is only looked at, and another agent\x27s folder inside it is never written", () => {
  const s = world();
  assert.equal(ask(s, folder("fld_work"), "edit").effect, "deny");
  assert.equal(ask(s, fresh("fld_home"), "edit").effect, "deny");
});

test("a helper an agent started is lent nothing", () => {
  const s = world();
  s.makerOf = (id) => (id === "agt_helper" ? "agt_cy" : undefined);
  // even where its maker may
  s.putGrant({ id: "g_cy", subject_kind: "actor", subject_id: "agt_cy", resource_type: "folder", resource_id: "fld_work", level: "edit" });
  assert.equal(ask(s, file("fil_in"), "view", { principal: "agt_helper" }).effect, "deny");
});

test("a helper an agent started is not lent a private task, even where its maker may open it", () => {
  const s = world();
  s.makerOf = (id) => (id === "agt_helper" ? "agt_cy" : undefined);
  s.putResource({ id: "tsk_own", type: "task", parent_id: null, label: 0, owner_id: "usr_ada", holds: 0, own_people: true } as never);
  s.putResource({ id: "thr_own", type: "thread", parent_id: "tsk_own", label: 0, owner_id: "usr_ada", holds: 0 });
  s.putGrant({ id: "g_cy", subject_kind: "actor", subject_id: "agt_cy", resource_type: "task", resource_id: "tsk_own", level: "edit" } as never);
  for (const [type, id] of [["task", "tsk_own"], ["thread", "thr_own"]] as const) for (const level of ["view", "edit"] as const) {
    const at = (principal: string) => authorize(s, { principal, actingFor: "usr_ada", action: { perm: null, level }, resource: { type, id }, now: 1 }).effect;
    assert.equal(at("agt_cy"), "allow", "the maker " + type + " " + level);
    assert.equal(at("agt_helper"), "deny", "the helper " + type + " " + level);
  }
});
