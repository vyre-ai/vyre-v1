// A question nobody answers still ends on time, though the owner of the Space can not read it (the server makes it, and sets its timers, in the name of the owner).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootReach, type Reach } from "./support/reach-kit.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let r: Reach, resource: { type: string; id: string };
const db = (): Any => (r.d as Any).schedule.db;
const hold = (taskId: string): Any => db().all("SELECT * FROM gate_holds WHERE task_id = ?", taskId)[0];
const card = async (who: string, taskId: string): Promise<Any> => (await r.as(who, "tasks.get", { taskId })).data.task;

before(async () => {
  r = await bootReach();
  const folder = (await r.must("owner", "vault.folders.create", { name: "Shop", scope: "shared" })).folder.id;
  const item = (await r.must("owner", "vault.item.put", { folderId: folder, name: "Shop key", kind: "other", fields: [{ key: "k", value: "v", secret: true }] })).item.id;
  resource = { type: "vault_item", id: item };
  await r.must("owner", "access.share", { resource, subject: { kind: "person", id: "usr_noah" }, level: "manage" });
});
after(async () => { await r?.stop(); });

/** The one new question this makes the agent of the member ask. */
async function asked(run: () => Promise<unknown>): Promise<string> {
  const ids = (): string[] => db().all("SELECT task_id FROM gate_holds").map((h: Any) => h.task_id);
  const had = ids();
  await run();
  const made = ids().filter((id) => !had.includes(id));
  assert.equal(made.length, 1, "one question");
  return made[0]!;
}
const share = (personId: string) => asked(() => r.act("member", "access_share", { resource, subject: { kind: "person", id: personId }, level: "use" }));
/** A question for the member alone: their agent makes a task for a colleague, in a chat that asks first. (A post asks nobody since 26 Dec 2026: agents post without a card.) */
const askFirst = (words: string) =>
  asked(async () => {
    const t = (await r.must("member", "chat.start", { kind: "chat", agentIds: [r.assistant("member")] })).thread.threadId;
    await r.must("member", "threads.set_mode", { threadId: t, mode: "ask" });
    await r.chain("member", [{ k: "x", tool: "tasks_create", input: () => ({ title: words, assigned: { kind: "person", id: "usr_sana" } }) }], undefined, r.assistant("member"), t);
  });
/** Its timer is due now: runs it, and says what it answered. */
async function due(job: string): Promise<void> {
  db().run("UPDATE host_schedule SET run_at = 1 WHERE id = ?", job);
  await (r.d as Any).schedule.tick();
  const left = db().all("SELECT state, last_error FROM host_schedule WHERE id = ?", job)[0];
  assert.equal(left, undefined, `the timer ran: ${JSON.stringify(left)}`);
}
async function timeOut(taskId: string): Promise<void> {
  db().run("UPDATE gate_holds SET expires_at = 1 WHERE task_id = ?", taskId);
  await due(hold(taskId).expire_schedule);
}
const rule = (more: Record<string, unknown>) => r.must("owner", "gate.rules.set", { act: "access", scope: "space", mode: "hold", ...more });

test("a question that is dropped when its time is over is closed for whoever had it", async () => {
  await rule({ approvers: "role:admin", onTimeout: "drop" });
  const id = await share("usr_mia");
  await timeOut(id);
  assert.equal(hold(id).state, "expired");
  assert.equal((await card("usr_adam", id)).state, "canceled", "no open question is left behind");
});

test("a question that is passed up goes from the admins to the owner", async () => {
  await rule({ approvers: "role:admin", onTimeout: "escalate", escalateTo: "role" });
  const id = await share("usr_sana");
  await timeOut(id);
  assert.deepEqual([hold(id).state, JSON.parse(hold(id).approver).id], ["held", "rol_owner"]);
  assert.equal((await card("owner", id)).approver.id, "rol_owner", "the card says the same");
  assert.equal(db().all("SELECT principal_id FROM host_schedule WHERE id = ?", hold(id).expire_schedule)[0].principal_id, "svc_host", "its second timer runs as the server as well");
  const taken = await r.as("usr_adam", "tasks.assign", { taskId: id, slot: "approver", to: { kind: "role", id: "rol_admin" } });
  assert.notEqual(taken.status, 200, "an admin does not take it back");
  assert.notEqual((await r.as("usr_adam", "tasks.act", { taskId: id, action: "approve" })).status, 200, "nor answers it");
  assert.equal((await r.as("owner", "tasks.act", { taskId: id, action: "reject", note: "No" })).status, 200, "and the owner answers");
});

test("a question for one person is passed up to the admins, and the timer an earlier version set in the name of the owner does the same", async () => {
  await rule({ onTimeout: "escalate", escalateTo: "role" });
  for (const old of [false, true]) {
    const id = await share(old ? "usr_adam" : "usr_mia");
    assert.equal(hold(id).approver.includes("usr_noah"), true, hold(id).approver);
    const job = hold(id).expire_schedule;
    const runsAs = (): string => db().all("SELECT principal_id FROM host_schedule WHERE id = ?", job)[0].principal_id;
    if (old) {
      db().run("UPDATE host_schedule SET principal_kind = 'person', principal_id = 'usr_olivia' WHERE id = ?", job);
      (r.d as Any).schedule.gateTimersToHost(); // what the server does when it starts
    }
    assert.equal(runsAs(), "svc_host");
    assert.equal(await card("usr_adam", id), undefined, "an admin does not read it before");
    await timeOut(id);
    assert.deepEqual([hold(id).state, JSON.parse(hold(id).approver).id], ["held", "rol_admin"]);
    assert.equal((await r.as("usr_adam", "tasks.act", { taskId: id, action: "reject", note: "No" })).status, 200, "an admin answers");
  }
});

test("the server stopped while it ended a question: after the start the card is closed as well", async () => {
  const id = await askFirst("half-done words");
  db().run("UPDATE gate_holds SET state = 'expired', decided_by = 'system' WHERE task_id = ?", id);
  await due(hold(id).expire_schedule);
  assert.equal((await card("member", id)).state, "canceled");
});

test("a question for one person, whom nobody stands in for, ends too, and the owner still meets nothing of it", async () => {
  const id = await askFirst("late-heron words");
  assert.equal(JSON.parse(hold(id).approver).id, "usr_noah", hold(id).approver);
  await timeOut(id);
  assert.equal(hold(id).state, "expired");
  assert.equal((await card("member", id)).state, "canceled");
  for (const who of ["owner", "usr_adam"]) assert.equal(await card(who, id), undefined, who);
});

test("the reminder before that reaches who is asked", async () => {
  const id = await askFirst("early-wren words");
  await due(hold(id).backstop_schedule);
  const said = (await r.must("member", "notifications.list", {})) as Any;
  assert.ok(JSON.stringify(said).includes("approval.backstop"), JSON.stringify(said).slice(0, 600));
});
