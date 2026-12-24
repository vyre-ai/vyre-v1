// A yes that could change nothing is never asked for: an agent that would put somebody's request behind another task is refused first.
import test from "node:test";
import assert from "node:assert/strict";
import { hideRefusal } from "../src/daemon/hide-refusal.ts";

const dana = { kind: "person", id: "usr_dana" };
const bot = { kind: "agent", id: "agt_a" };
const tasks: Record<string, object> = {
  asks_dana: { kind: "answer", state: "todo", assigned: dana, createdBy: "usr_olivia" },
  answered: { kind: "answer", state: "done", assigned: dana, createdBy: "usr_olivia" },
  asks_bot: { kind: "answer", state: "todo", assigned: bot, createdBy: "usr_olivia" },
  work: { kind: "work", state: "doing", assigned: dana, createdBy: "usr_olivia" },
  loose: { kind: "unblock", state: "todo", assigned: bot, createdBy: bot.id },
  question: { kind: "approve", state: "awaiting_approval", approver: dana, createdBy: bot.id, source: { kind: "gate", id: "hld_1" } },
  settled: { kind: "approve", state: "done", approver: dana, createdBy: bot.id, source: { kind: "gate", id: "hld_2" } },
  there: { kind: "unblock", state: "todo", assigned: bot, createdBy: bot.id, parentTaskId: "asks_dana" },
};
const asked: string[] = [];
const refuse = hideRefusal(
  (s) => s.principal.kind !== "person",
  async (_cap, i, person) => {
    asked.push(person);
    const task = tasks[(i as { taskId: string }).taskId];
    if (!task) throw { error: { code: "validation.not_found" } };
    return { task };
  },
);
const agent = { principal: bot, actingFor: "usr_olivia" };
type Seed = Parameters<typeof refuse>[2];
const went = async (cap: string, input: object, seed: object = agent): Promise<string> => {
  try {
    await refuse(cap, input, seed as Seed);
    return "goes on";
  } catch (e) {
    return (e as { error?: { details?: { reason?: string } } }).error?.details?.reason ?? JSON.stringify(e);
  }
};

test("each way to put somebody's request behind another task is refused, open or answered", async () => {
  for (const id of ["asks_dana", "answered"]) {
    assert.match(await went("tasks.create", { kind: "unblock", parentTaskId: id }), /wrong_actor/, id);
    assert.match(await went("tasks.update", { taskId: "loose", parentTaskId: id }), /wrong_actor/, id);
    assert.match(await went("projects.link_tasks", { fromTaskId: "work", toTaskId: id }), /wrong_actor/, id);
  }
  assert.deepEqual([...new Set(asked)], ["usr_olivia"], "read as the person the agent works for");
});

test("an open question of the Gate is changed by nobody but a person, so an agent hears no at once", async () => {
  for (const cap of ["tasks.update", "tasks.snooze", "tasks.links.add", "tasks.links.remove", "tasks.dependencies.add", "tasks.dependencies.remove"]) {
    assert.equal(await went(cap, { taskId: "question" }), "waits_for_answer", cap);
    assert.equal(await went(cap, { taskId: "settled" }), "goes on", `${cap}, answered`);
    assert.equal(await went(cap, { taskId: "question" }, { principal: dana, actingFor: "usr_dana" }), "goes on", `${cap}, a person`);
    assert.equal(await went(cap, { taskId: "question" }, { ...agent, callerModule: "gate" }), "goes on", `${cap}, the Gate itself`);
  }
});

test("everything that can work goes on", async () => {
  assert.equal(await went("projects.link_tasks", { fromTaskId: "asks_dana", toTaskId: "work" }), "goes on", "work that waits for a request hides nothing");
  for (const id of ["asks_bot", "work"]) {
    assert.equal(await went("tasks.create", { kind: "unblock", parentTaskId: id }), "goes on", id);
  }
  assert.equal(await went("tasks.create", { kind: "work", parentTaskId: "asks_dana" }), "goes on", "work under it hides nothing");
  assert.equal(await went("tasks.update", { taskId: "there", parentTaskId: "asks_dana", title: "x" }), "goes on", "it was there already");
  assert.equal(await went("tasks.update", { taskId: "work", parentTaskId: "asks_dana" }), "goes on", "not a blocking task");
  assert.equal(await went("tasks.dependencies.add", { taskId: "asks_dana", dependsOnId: "work" }), "goes on", "its question says what happens, so a person is asked");
  const block = { kind: "unblock", parentTaskId: "asks_dana" };
  assert.equal(await went("tasks.create", { ...block, parentTaskId: "gone" }), "goes on", "the save says it is not there");
  assert.equal(await went("tasks.create", block, { principal: dana, actingFor: "usr_dana" }), "goes on", "a person");
  assert.equal(await went("tasks.create", block, { ...agent, callerModule: "access" }), "goes on", "a part that makes its own card");
});
