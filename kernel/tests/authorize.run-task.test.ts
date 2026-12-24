// A task that a run of a Personal automation made lives under that run: nobody made it by name, and the person whose automation it is works on it. Nobody else finds it.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../src/authorize/index.ts";
import { ON_TASK } from "../../lib/trust.ts";

/** Olivia's automation ran and left a task. `shared`: the automation was given to the Space, and a run from before that stayed with her. */
function world(shared = false): AccessSnapshot {
  const s = new AccessSnapshot();
  s.putRole({ id: "rol_member", clearance: 3, perms: [], name: "Member" });
  s.putGrant({ id: "g_m", subject_kind: "role", subject_id: "rol_member", resource_type: "space", resource_id: "spc", level: "edit" });
  for (const id of ["usr_olivia", "usr_noah"]) {
    s.putPrincipal({ id, kind: "person", status: "active", name: id });
    s.addPrincipalRole({ holder: id, role: "rol_member" });
  }
  const put = (id: string, type: string, parent_id: string | null, owner_id: string | null): void =>
    s.putResource({ id, type, parent_id, label: 0, owner_id, holds: 0 });
  put("spc", "space", null, null);
  put("aut_1", "automation", shared ? "spc" : null, "usr_olivia");
  put("run_old", "run", shared ? null : "aut_1", "usr_olivia");
  put("tsk_old", "task", "run_old", null);
  put("thr_old", "thread", "tsk_old", null);
  put("run_new", "run", "aut_1", "usr_olivia");
  put("tsk_new", "task", "run_new", null);
  return s;
}
const TYPE: Record<string, string> = { tsk: "task", thr: "thread", run: "run", aut: "automation" };
const may = (s: AccessSnapshot, principal: string, id: string, level: "view" | "edit" | "manage" = "view"): boolean =>
  authorize(s, { principal, action: { perm: null, level }, resource: { type: TYPE[id.slice(0, 3)]!, id }, now: 1_000 }).effect === "allow";

test("the person whose automation it is works on the task and in its chat, up to Edit", () => {
  const s = world();
  for (const id of ["tsk_old", "thr_old"]) {
    assert.equal(may(s, "usr_olivia", id, "edit"), true, id);
    assert.equal(may(s, "usr_olivia", id, "manage"), false, `${id}: not more than Edit`);
    assert.equal(may(s, "usr_noah", id), false, id);
  }
});

test("a run that stayed behind when the automation was given to the Space keeps its task closed", () => {
  const s = world(true);
  assert.equal(may(s, "usr_noah", "tsk_new"), true, "what it does now is everybody's");
  assert.equal(may(s, "usr_noah", "tsk_old"), false, "what it did before is not");
  assert.equal(may(s, "usr_olivia", "tsk_old", "edit"), true);
});

test("somebody put on the task sees that task and its chat, not the run or the automation", () => {
  const s = world();
  s.putGrant({ id: "g_on", subject_kind: "actor", subject_id: "usr_noah", resource_type: "task", resource_id: "tsk_old", level: "use", source: ON_TASK });
  for (const [id, sees] of [["tsk_old", true], ["thr_old", true], ["tsk_new", false], ["run_old", false], ["aut_1", false]] as const)
    assert.equal(may(s, "usr_noah", id), sees, id);
});
