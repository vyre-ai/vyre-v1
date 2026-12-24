// What waits for a person stays on their list: an agent can not hide it under a blocking task, pass it up, or hold it.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, reasonOf } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, as, bob, bot, bot2, finance, newTask, owner } from "../fixtures/seed.ts";

type Who = Parameters<Harness["call"]>[2];
const agent = as(bot, { actingFor: alice.id });
const own = { id: owner.id };
const made = async (h: Harness, over: Record<string, unknown>, who: Who): Promise<string> =>
  (await h.call("tasks.create", newTask(over), who)).task.id as string;
const why = (p: Promise<unknown>): Promise<unknown> => p.then(() => "went through", reasonOf);
const listed = async (h: Harness, id: string, who: Who): Promise<boolean> =>
  JSON.stringify(await h.call("tasks.needs_you", {}, who)).includes(id);
const REQUESTS = ["answer", "review", "approve"];

test("an agent does not hide a request behind a new blocking task, nor behind one it moves there", async () => {
  const h = harness({ authorize: () => true });
  for (const kind of REQUESTS) {
    const id = await made(h, { kind, assigned: alice }, own);
    assert.equal(await why(made(h, { kind: "unblock", assigned: bot, parentTaskId: id }, agent)), "wrong_actor", kind);
    const loose = await made(h, { kind: "unblock", assigned: bot }, agent);
    assert.equal(await why(h.call("tasks.update", { taskId: loose, parentTaskId: id }, agent)), "wrong_actor", kind);
    assert.equal(await listed(h, id, { id: alice.id }), true, kind);
  }
});

test("a blocking task still goes under the agent's own work, under what it asked for itself, and wherever a person or a part of Vyre puts it", async () => {
  const h = harness({ authorize: () => true });
  const block = (parentTaskId: string, who: Who): Promise<unknown> =>
    why(made(h, { kind: "unblock", assigned: alice, parentTaskId }, who));
  assert.equal(await block(await made(h, { assigned: bot }, own), agent), "went through", "its work");
  assert.equal(await block(await made(h, { kind: "answer", assigned: alice }, agent), agent), "went through", "its question");
  const id = await made(h, { kind: "answer", assigned: alice }, own);
  assert.equal(await why(made(h, { assigned: bot, parentTaskId: id }, agent)), "went through", "plain work hides nothing");
  assert.equal(await block(id, { ...agent, callerModule: "google", forwarded: true } as Who), "wrong_actor", "passed on for the agent");
  assert.equal(await block(id, { ...agent, callerModule: "google" } as Who), "went through", "a part of Vyre");
  assert.equal(await block(id, { id: alice.id }), "went through", "a person");
});

test("an agent does not pass a request up to somebody else; the Gate does when nobody answers", async () => {
  const h = harness({ authorize: () => true });
  h.callee("notifications.delegate.resolve", () => ({ delegate: { kind: "person", id: bob.id }, walked: 1 }));
  for (const kind of REQUESTS) {
    const id = await made(h, { kind, assigned: alice }, own);
    const up = (who: Who): Promise<unknown> => why(h.call("tasks.escalate", { taskId: id, reason: "manual" }, who));
    assert.equal(await up(agent), "wrong_actor", kind);
    assert.equal(await listed(h, id, { id: alice.id }), true, kind);
    assert.equal(await up({ ...agent, callerModule: "gate" } as Who), "went through", kind);
  }
});

test("a request for a role that an agent holds is still on the list, and a person takes it or gives it back", async () => {
  const h = harness({ authorize: (who) => who.id !== "usr_other" });
  for (const kind of REQUESTS)
    for (const how of ["tasks.take", "tasks.release"]) {
      const id = await made(h, { kind, assigned: finance }, own);
      h.db.run("UPDATE tasks_meta SET taken_by = ?, taken_at = 1 WHERE id = ?", bot.id, id);
      assert.equal(await listed(h, id, { id: bob.id }), true, `${kind} listed`);
      assert.notEqual(await why(h.call(how, { taskId: id }, { id: "usr_other" })), "went through", "not theirs");
      assert.notEqual(await why(h.call(how, { taskId: id }, as(bot2, { actingFor: bob.id }))), "went through", "another agent");
      assert.notEqual(await why(h.call(how, { taskId: id }, { kind: "automation", id: "aut_daily" } as unknown as Who)), "went through", "an automation");
      const t = (await h.call(how, { taskId: id }, { id: bob.id })).task;
      assert.equal(t.takenBy, how === "tasks.take" ? bob.id : undefined, `${kind} ${how}`);
    }
});

test("plain work an agent took stays with it, and what a person took stays theirs", async () => {
  const h = harness({ authorize: () => true });
  const work = await made(h, { assigned: finance }, own);
  await h.call("tasks.take", { taskId: work }, agent);
  assert.equal(await why(h.call("tasks.take", { taskId: work }, { id: bob.id })), "taken");
  assert.equal(await why(h.call("tasks.release", { taskId: work }, { id: bob.id })), "wrong_actor");
  const ask = await made(h, { kind: "answer", assigned: finance }, own);
  await h.call("tasks.take", { taskId: ask }, { id: alice.id });
  assert.equal(await why(h.call("tasks.take", { taskId: ask }, { id: bob.id })), "taken");
  assert.equal(await why(h.call("tasks.release", { taskId: ask }, { id: bob.id })), "wrong_actor");
});

test("a request for a role that an agent holds is answered by a person without taking it first", async () => {
  const h = harness({ authorize: () => true });
  const id = await made(h, { kind: "answer", assigned: finance }, own);
  h.db.run("UPDATE tasks_meta SET taken_by = ?, taken_at = 1 WHERE id = ?", bot.id, id);
  assert.equal(await why(h.call("tasks.act", { taskId: id, action: "answer", note: "Yes" }, { id: bob.id })), "went through");
});

test("whoever checks the work does not take it from the one who did it", async () => {
  const h = harness({ authorize: () => true });
  for (const doer of [as(bot), { id: alice.id }]) {
    const id = await made(h, { assigned: finance, reviewer: bob }, own);
    await h.call("tasks.take", { taskId: id }, doer);
    for (const to of ["doing", "in_review"]) await h.call("tasks.transition", { taskId: id, to }, doer);
    assert.equal(await why(h.call("tasks.take", { taskId: id }, { id: bob.id })), "taken", doer.id);
    assert.equal(await why(h.call("tasks.release", { taskId: id }, { id: bob.id })), "wrong_actor", doer.id);
  }
});

test("work that was handed in is on the list of whoever checks it, also while it is blocked", async () => {
  const h = harness({ authorize: () => true });
  for (const slot of ["reviewer", "approver"]) {
    const id = await made(h, { assigned: bot, [slot]: alice }, own);
    await h.call("tasks.transition", { taskId: id, to: "doing" }, as(bot));
    await made(h, { kind: "unblock", assigned: bot, parentTaskId: id }, as(bot));
    assert.equal(await listed(h, id, { id: alice.id }), false, "still being worked on");
    await h.call("tasks.submit", { taskId: id, summary: "Ready" }, as(bot));
    const item = (await h.call("tasks.needs_you", {}, { id: alice.id })).items.find((i: { task: { id: string } }) => i.task.id === id);
    assert.equal(item?.yourTurn, true, slot);
    assert.equal(item.task.blocked, true, "and it still says it is blocked");
  }
});

test("an agent does not hang a blocking task under an answered request, so it is on the list when it is opened again", async () => {
  const h = harness({ authorize: () => true });
  const id = await made(h, { kind: "answer", assigned: alice }, own);
  await h.call("tasks.act", { taskId: id, action: "answer", note: "Yes" }, { id: alice.id });
  assert.equal(await why(made(h, { kind: "unblock", assigned: bot, parentTaskId: id }, agent)), "wrong_actor");
  const loose = await made(h, { kind: "unblock", assigned: bot }, agent);
  assert.equal(await why(h.call("tasks.update", { taskId: loose, parentTaskId: id }, agent)), "wrong_actor");
  await h.call("tasks.transition", { taskId: id, to: "todo" }, { id: alice.id });
  assert.equal(await listed(h, id, { id: alice.id }), true);
});

test("an agent does not make somebody's request wait on another task, open or answered", async () => {
  const h = harness({ authorize: () => true });
  for (const kind of REQUESTS) {
    const id = await made(h, { kind, assigned: alice }, own);
    const other = await made(h, { assigned: bot }, agent);
    assert.equal(await why(h.call("tasks.dependencies.add", { taskId: id, dependsOnId: other }, agent)), "wrong_actor", kind);
    assert.equal(await listed(h, id, { id: alice.id }), true, kind);
    assert.equal(await why(h.call("tasks.dependencies.add", { taskId: id, dependsOnId: other }, { id: alice.id })), "went through", "a person");
  }
});

test("a person's yes to exactly this makes the request wait; a yes to something wider does not", async () => {
  const h = harness({ authorize: () => true });
  for (const kind of REQUESTS) {
    const id = await made(h, { kind, assigned: alice }, own);
    const other = await made(h, { assigned: bot }, agent);
    const add = (over: object): Promise<unknown> => why(h.call("tasks.dependencies.add", { taskId: id, dependsOnId: other }, { ...agent, ...over } as Who));
    assert.equal(await add({ approvedBy: alice.id, callerCap: "projects.create", callerModule: "projects" }), "wrong_actor", kind);
    assert.equal(await add({ approvedBy: "svc_host", callerCap: "gate.release" }), "wrong_actor", kind);
    assert.equal(await add({ approvedBy: alice.id, callerCap: "gate.release" }), "went through", kind);
  }
});
