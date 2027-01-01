// A fresh start takes the chat and the lead of a goal. The goal goes on with another lead in a new chat its owner reads and writes in, also when the server made that chat or an admin pressed Resume.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { bootHour, invite, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let h: Hour, bea: Person, cal: Person;
let goalId: string, rootTaskId: string, lead: string;
const key = () => globalThis.crypto.randomUUID();
function rows(sql: string, ...args: string[]): Any[] {
  const db = new DatabaseSync(path.join(h.dir, "modules.db"), { readOnly: true });
  try {
    return db.prepare(sql).all(...args) as Any[];
  } finally {
    db.close();
  }
}
const agent = async (name: string): Promise<string> =>
  (await bea.call("agents.create", { name, role: "Help.", sharing: "me", idempotencyKey: key() })).agent.agentId as string;
const adminAgent = async (name: string): Promise<string> =>
  (await h.owner.call("agents.create", { name, role: "Help.", sharing: "me", idempotencyKey: key() })).agent.agentId as string;
const goal = async (): Promise<Any> => (await bea.call("goals.get", { goalId })).goal;
const assigned = async (): Promise<string> => ((await bea.call("tasks.get", { taskId: rootTaskId })) as Any).task.assigned.id;

/** An admin outside the goal's chat makes themselves, or their agent, part of the goal: each is refused and nothing changes. */
async function shutOut(when: string): Promise<void> {
  const was = await goal();
  const me = h.owner.personId;
  for (const patch of [
    { owner: me },
    { helpers: [...was.helpers, { kind: "person", id: me }] },
    { helpers: [...was.helpers, { kind: "agent", id: await adminAgent(`Ear, ${when}`) }] },
  ]) {
    const r = (await h.owner.attempt("goals.update", { goalId, ...patch })) as Any;
    assert.equal(r.ok, false, `${when}: ${JSON.stringify(patch)}`);
    assert.match(JSON.stringify(r.error), /not_found/);
  }
  const now = await goal();
  assert.deepEqual([now.owner, now.helpers], [was.owner, was.helpers]);
}

before(async () => {
  h = await bootHour("goalrechat");
  [bea, cal] = ["bea", "cal"].map((n) => h.person(n, n, `${n}@firm.test`, `${n} horse battery staple 9`)) as [Person, Person];
  for (const p of [bea, cal]) await join(h, p, await invite(h, p.email), { device: "web" });
  const made = (await bea.call("goals.create", {
    title: "Fill the lab",
    finish: { kind: "owner", line: "Done" },
    deadline: Date.now() + 5 * 864e5,
    leadAgentId: await agent("Desk"),
    helpers: [{ kind: "person", id: cal.personId }],
    start: true,
    idempotencyKey: key(),
  })) as Any;
  goalId = made.goal.id;
  rootTaskId = (await goal()).rootTaskId;
  await h.owner.call("backup.config_set", { target: { kind: "local", path: path.join(h.dir, "kept-backups") }, schedule: "0 3 * * *", enabled: true });
  const space = (await h.owner.call("agents.fresh_start.preview", {})).space as string;
  await h.owner.call("agents.fresh_start.run", { space, confirm: true, idempotencyKey: key() });
  const end = Date.now() + 60_000;
  while (rows("SELECT 1 FROM agents_fresh_start WHERE doneAt IS NOT NULL").length === 0) {
    assert.ok(Date.now() < end, "the fresh start is done");
    await new Promise((r) => setTimeout(r, 100));
  }
});
after(async () => {
  await h?.stop();
});

test("the owner and the helper read and write in the goal's new chat, and an admin gets no seat in it", async () => {
  // Bea's goal has no project, so it is private: an admin can neither open nor change it while Bea is here
  const admins = await h.owner.attempt("goals.update", { goalId, leadAgentId: await adminAgent("Early") });
  assert.match(JSON.stringify((admins as Any).error), /not_found/, "an admin's agent would read along in the owner's new chat");
  await shutOut("the chat is gone");
  lead = await agent("Fresh");
  await bea.call("goals.update", { goalId, leadAgentId: lead });
  assert.equal(await assigned(), lead, "the main task goes to the new lead");
  assert.equal((await h.owner.attempt("goals.resume", { goalId })).ok, false);
  await bea.call("goals.resume", { goalId });
  await h.d.hooks!.runPeriodic("goals.clock");
  const threadId = (await goal()).threadId as string;
  assert.ok(threadId, "the owner is told which chat it is");
  for (const p of [bea, cal]) await p.call("chat.post", { threadId, body: `hello from ${p.label}`, idempotencyKey: key() });
  assert.equal((await h.owner.attempt("chat.messages.list", { threadId })).ok, false);
  assert.doesNotMatch(JSON.stringify(await bea.call("goals.activity", { goalId })), /Could not add/);
});

test("an admin who is not in the goal's chat can not give it another lead: nothing changes", async () => {
  const r = (await h.owner.attempt("goals.update", { goalId, leadAgentId: await adminAgent("Other") })) as Any;
  assert.equal(r.ok, false);
  assert.match(JSON.stringify(r.error), /not_found/);
  assert.equal((await goal()).leadAgentId, lead);
  assert.equal(await assigned(), lead);
});

test("an admin who is not in the goal's chat can not become its owner or helper, the owner takes the helper off", async () => {
  await shutOut("the chat is there");
  await bea.call("goals.update", { goalId, helpers: [] });
  assert.deepEqual((await goal()).helpers, []);
});

test("when the owner has left the company, an admin takes the goal over; a main task that stays behind is said", async () => {
  await h.owner.call("members.suspend", { personId: bea.personId });
  await h.owner.call("goals.update", { goalId, owner: h.owner.personId });
  const mine = await adminAgent("Heir");
  await h.owner.call("goals.update", { goalId, leadAgentId: mine });
  const g = ((await h.owner.call("goals.get", { goalId })) as Any).goal;
  assert.equal(g.owner, h.owner.personId);
  assert.equal(g.leadAgentId, mine);
  assert.match(JSON.stringify(await h.owner.call("goals.activity", { goalId })), /The main task stays with/);
});

test("an owner who was removed for good leaves no goal nobody can take over", async () => {
  const made = (await cal.call("goals.create", {
    title: "Call the clinics",
    finish: { kind: "owner", line: "Done" },
    deadline: Date.now() + 5 * 864e5,
    leadAgentId: (await cal.call("agents.create", { name: "Clinics", role: "Help.", sharing: "me", idempotencyKey: key() })).agent.agentId,
    start: true,
    idempotencyKey: key(),
  })) as Any;
  const id = made.goal.id as string;
  assert.equal((await h.owner.attempt("goals.update", { goalId: id, owner: h.owner.personId })).ok, false, "cal is still here");
  await h.owner.call("members.remove", { personId: cal.personId, plan: [] });
  await h.owner.call("goals.update", { goalId: id, owner: h.owner.personId });
  assert.equal(((await h.owner.call("goals.get", { goalId: id })) as Any).goal.owner, h.owner.personId);
});
