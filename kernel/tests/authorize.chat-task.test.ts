// A task made from a chat lives under that chat: whoever the chat lets in sees it, and besides them only its owner and the people put on it.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../src/authorize/index.ts";
import { ON_TASK } from "../../lib/trust.ts";

const NOW = 1_000;
/** Olivia talks with an agent in a chat of her own. A task came from it, and so did a run with a task of its own. */
function world(inChat: readonly string[] | null): AccessSnapshot {
  const s = new AccessSnapshot();
  s.putRole({ id: "rol_member", clearance: 3, perms: [], name: "Member" });
  s.putGrant({ id: "g_m", subject_kind: "role", subject_id: "rol_member", resource_type: "space", resource_id: "spc", level: "edit" });
  for (const id of ["usr_olivia", "usr_noah", "usr_sana"]) {
    s.putPrincipal({ id, kind: "person", status: "active", name: id });
    s.addPrincipalRole({ holder: id, role: "rol_member" });
  }
  s.putPrincipal({ id: "usr_guest", kind: "person", status: "active", name: "Guest" });
  s.putGrant({ id: "g_g", subject_kind: "actor", subject_id: "usr_guest", resource_type: "thread", resource_id: "thr_1", level: "use" });
  const put = (id: string, type: string, parent_id: string | null): void =>
    s.putResource({ id, type, parent_id, label: 0, owner_id: type === "space" ? null : "usr_olivia", holds: 0 });
  put("spc", "space", null);
  put("thr_1", "thread", "spc");
  put("tsk_1", "task", "thr_1");
  put("thr_of_task", "thread", "tsk_1");
  put("run_1", "run", "thr_1");
  put("tsk_run", "task", "run_1");
  put("tsk_plain", "task", "spc");
  if (inChat) s.chatOpenTo = (_thread, who, task) => (asked.push(task), inChat.includes(who.id));
  return s;
}
const asked: string[] = [];
const TYPE: Record<string, string> = { tsk: "task", thr: "thread", run: "run" };
const may = (s: AccessSnapshot, principal: string, id: string): boolean =>
  authorize(s, { principal, action: { perm: null, level: "view" }, resource: { type: TYPE[id.slice(0, 3)]!, id }, now: NOW }).effect === "allow";
const FROM_CHAT = ["tsk_1", "thr_of_task", "tsk_run"];

test("the chat hears which task it is about, also for the chat of that task and through a run", () => {
  const s = world(["usr_sana"]);
  for (const [id, task] of [["tsk_1", "tsk_1"], ["thr_of_task", "tsk_1"], ["tsk_run", "tsk_run"]] as const) {
    asked.length = 0;
    may(s, "usr_sana", id);
    assert.deepEqual([...new Set(asked)], [task], id);
  }
});

test("a colleague outside the chat does not see its tasks, their chats, or the tasks of its runs", () => {
  const s = world(["usr_olivia"]);
  for (const id of FROM_CHAT) {
    assert.equal(may(s, "usr_noah", id), false, id);
    assert.equal(may(s, "usr_olivia", id), true, id);
  }
  assert.equal(may(s, "usr_noah", "tsk_plain"), true, "an ordinary task stays open");
});

test("who is in the chat sees its tasks, a guest does not", () => {
  const s = world(["usr_olivia", "usr_sana", "usr_guest"]);
  for (const id of FROM_CHAT) assert.equal(may(s, "usr_sana", id), true, id);
  for (const id of ["tsk_1", "tsk_run"]) assert.equal(may(s, "usr_guest", id), false, id);
});

test("somebody put on the task sees that task and its chat, and no other", () => {
  const s = world(["usr_olivia"]);
  s.putGrant({ id: "g_on", subject_kind: "actor", subject_id: "usr_noah", resource_type: "task", resource_id: "tsk_1", level: "use", source: ON_TASK });
  assert.equal(may(s, "usr_noah", "tsk_1"), true);
  assert.equal(may(s, "usr_noah", "thr_of_task"), true);
  assert.equal(may(s, "usr_noah", "tsk_run"), false);
  s.putGrant({ id: "g_on2", subject_kind: "actor", subject_id: "usr_noah", resource_type: "task", resource_id: "tsk_run", level: "use", source: ON_TASK });
  assert.equal(may(s, "usr_noah", "tsk_run"), true, "also when the task came from a run");
});

test("with nobody to ask about the chat, its tasks are closed", () => {
  const s = world(null);
  for (const id of FROM_CHAT) assert.equal(may(s, "usr_noah", id), false, id);
  assert.equal(may(s, "usr_olivia", "tsk_1"), true, "the owner keeps their own");
});
