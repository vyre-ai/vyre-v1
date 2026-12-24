// A task given to an agent lives under that agent: closed with a private one, and an ordinary task of the Space when everybody may use the agent.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../src/authorize/index.ts";
import type { GrantRow } from "../src/authorize/types.ts";

const NOW = 1_000;
type Level = "view" | "use" | "edit" | "manage";
type To = Pick<GrantRow, "subject_kind" | "subject_id"> & Partial<GrantRow>;
const everyone: To = { subject_kind: "group", subject_id: "grp_everyone" };

/** Mia's agent holds a task that Sana gave it (with its chat and a run), and has a run of its own beside it. */
function world(given: readonly To[] = []): AccessSnapshot {
  const s = new AccessSnapshot();
  for (const [id, level] of [["rol_owner", "manage"], ["rol_member", "edit"]] as const) {
    s.putRole({ id, clearance: 3, perms: [], name: id });
    s.putGrant({ id: `g_${id}`, subject_kind: "role", subject_id: id, resource_type: "space", resource_id: "spc", level });
  }
  for (const [id, role] of [["usr_boss", "rol_owner"], ["usr_mia", "rol_member"], ["usr_sana", "rol_member"], ["usr_noah", "rol_member"]] as const) {
    s.putPrincipal({ id, kind: "person", status: "active", name: id });
    s.addPrincipalRole({ holder: id, role });
    s.addMember({ group: "grp_everyone", member: id });
  }
  const put = (id: string, type: string, parent_id: string | null, owner_id: string): void =>
    s.putResource({ id, type, parent_id, label: 0, owner_id, holds: 0 });
  put("spc", "space", null, "usr_boss");
  put("agt_mia", "agent", "spc", "usr_mia");
  put("tsk_1", "task", "agt_mia", "usr_sana");
  put("thr_1", "thread", "tsk_1", "usr_sana");
  put("run_1", "run", "tsk_1", "usr_sana");
  put("run_own", "run", "agt_mia", "usr_sana");
  given.forEach((g, i) => s.putGrant({ id: `g_${i}`, resource_type: "agent", resource_id: "agt_mia", level: "use", ...g }));
  return s;
}
const TYPE: Record<string, string> = { agt: "agent", tsk: "task", thr: "thread", run: "run" };
const may = (s: AccessSnapshot, principal: string, level: Level, id: string, now = NOW): boolean =>
  authorize(s, { principal, action: { perm: null, level }, resource: { type: TYPE[id.slice(0, 3)]!, id }, now }).effect === "allow";
const OF_TASK = ["tsk_1", "thr_1", "run_1"];

test("the task of a private agent, its chat and its run are closed to a colleague and to the owner of the Space", () => {
  const s = world();
  for (const id of OF_TASK) for (const who of ["usr_noah", "usr_boss"]) assert.equal(may(s, who, "view", id), false, `${who} ${id}`);
});

test("the agent's person works on a task somebody else gave it, and does not manage it", () => {
  const s = world();
  for (const id of OF_TASK) assert.deepEqual([may(s, "usr_mia", "edit", id), may(s, "usr_mia", "manage", id)], [true, false], id);
});

test("being the agent's person opens its tasks, not everything that is kept under the agent", () => {
  assert.equal(may(world(), "usr_mia", "view", "run_own"), false);
});

test("somebody the agent is shared with sees its tasks", () => {
  const s = world([{ subject_kind: "actor", subject_id: "usr_noah" }]);
  for (const id of OF_TASK) assert.equal(may(s, "usr_noah", "view", id), true, id);
});

test("the task of an agent everybody may use is as open as any task: a member may edit it, the owner manages it", () => {
  const s = world([everyone]);
  for (const id of OF_TASK)
    assert.deepEqual([may(s, "usr_noah", "edit", id), may(s, "usr_noah", "manage", id), may(s, "usr_boss", "manage", id)], [true, false, true], id);
  assert.equal(may(s, "usr_noah", "edit", "agt_mia"), false, "the agent itself is still only used");
});

test("the tasks close in the moment the sharing with everybody ends", () => {
  const s = world([{ ...everyone, expires_at: NOW + 10 }]);
  assert.deepEqual([may(s, "usr_noah", "edit", "tsk_1"), may(s, "usr_noah", "view", "tsk_1", NOW + 11)], [true, false]);
});

test("whoever a person put on the task sees the task and its chat: not its runs, not the agent, not beyond Use", () => {
  const s = world();
  s.putGrant({ id: "g_named", subject_kind: "actor", subject_id: "usr_noah", resource_type: "task", resource_id: "tsk_1", level: "use", source: "on-task" });
  assert.deepEqual(OF_TASK.map((id) => may(s, "usr_noah", "use", id)), [true, true, false]);
  assert.equal(may(s, "usr_noah", "edit", "tsk_1"), false);
  assert.equal(may(s, "usr_noah", "view", "agt_mia"), false);
  assert.equal(may(s, "usr_boss", "view", "tsk_1"), false, "nobody else comes in with them");
});

test("a guest is not let in by being put on the task", () => {
  const s = world();
  s.putRole({ id: "rol_guest", clearance: 3, perms: [], name: "Guest" });
  s.putPrincipal({ id: "usr_gus", kind: "person", status: "active", name: "usr_gus" });
  s.addPrincipalRole({ holder: "usr_gus", role: "rol_guest" });
  assert.equal(s.info("usr_gus")?.guest, true);
  s.putGrant({ id: "g_named", subject_kind: "actor", subject_id: "usr_gus", resource_type: "task", resource_id: "tsk_1", level: "use", source: "on-task" });
  assert.equal(may(s, "usr_gus", "view", "tsk_1"), false);
});
