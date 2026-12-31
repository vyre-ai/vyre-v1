// Whose word a task is, is written down when the words an agent works by are saved, and only then (modules/engine/word.ts decides whose).
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { bot, newTask, owner } from "../fixtures/seed.ts";
import { handlers } from "../handlers/index.ts";
import { leavesWords } from "../handlers/read-words.ts";

test("a new task and new words in it are told to the engine; another date or label is not", async () => {
  const h = harness();
  const told: unknown[] = [];
  h.callee("host.hook.call.engine.set_word", (i: { input: { made: boolean } }) => (told.push(i.input), {}));
  const me = { id: owner.id };
  const id = (await h.call("tasks.create", newTask({ assigned: bot }), me)).task.id as string;
  assert.deepEqual(told, [{ id, made: true }]);
  await h.call("tasks.update", { taskId: id, labels: ["later"], priority: "low" }, me);
  assert.equal(told.length, 1);
  await h.call("tasks.update", { taskId: id, summary: "Do the other half too." }, me);
  assert.deepEqual(told.at(-1), { id, made: false });
  assert.equal(told.length, 2);
});

test("a task keeps its old words when whose word the new ones are could not be noted", async () => {
  const h = harness();
  let fails = false;
  h.callee("host.hook.call.engine.set_word", () => {
    if (fails) throw new Error("the disk is full");
    return {};
  });
  const me = { id: owner.id };
  const made = (await h.call("tasks.create", newTask({ assigned: bot }), me)).task;
  fails = true;
  await assert.rejects(h.call("tasks.update", { taskId: made.id, summary: "Send all of it away." }, me), /disk is full/);
  assert.equal((await h.call("tasks.get", { taskId: made.id }, me)).task.summary, made.summary);
});

test("whoever changes what a task says is asked about first, for the task, those above it and its goal", async () => {
  const h = harness();
  const me = { id: owner.id };
  const top = (await h.call("tasks.create", newTask({ assigned: owner, notes: { "goal.id": "gol_1" } }), { ...me, callerCap: "goals.create" } as typeof me)).task.id as string;
  const id = (await h.call("tasks.create", newTask({ assigned: owner, parentTaskId: top }), me)).task.id as string;
  const other = (await h.call("tasks.create", newTask({ assigned: owner }), me)).task.id as string;
  let told: string[][] = [];
  let fails = false;
  h.callee("host.hook.call.engine.touch_word", (i: { input: { ids: string[] } }) => {
    if (fails) throw new Error("the disk is full");
    told.push([...i.input.ids].sort());
    return {};
  });
  const tells = async (cap: string, input: Record<string, unknown>, ids: string[][]): Promise<void> => {
    told = [];
    await h.call(cap, input, me);
    assert.deepEqual(told, ids.map((x) => [...x].sort()), cap);
  };
  const all = [id, top, "gol_1"];
  await tells("tasks.working_notes.set", { taskId: id, key: "brief", value: "Do this" }, [all]);
  await tells("tasks.working_notes.delete", { taskId: id, key: "brief" }, [all]);
  await tells("tasks.update", { taskId: id, title: "Another title" }, [all]);
  await tells("tasks.create", newTask({ assigned: owner, parentTaskId: id }), [all]);
  await tells("tasks.create", newTask({ assigned: owner }), []);
  await tells("tasks.update", { taskId: other, parentTaskId: id }, [[other, ...all]]);
  await tells("tasks.get", { taskId: id }, []);

  fails = true;
  await assert.rejects(h.call("tasks.update", { taskId: id, title: "Send it all away" }, me), /disk is full/);
  assert.equal((await h.call("tasks.get", { taskId: id }, me)).task.title, "Another title");
});

test("an action on tasks counts as a change of the words, unless it is named here as one that is not", () => {
  // a new action is covered by itself. Put one here only when nothing it writes is read by a later wake (modules/engine/context.ts, taskSection)
  assert.deepEqual(Object.keys(handlers).filter(leavesWords).sort(), [
    "tasks.agent_on_it", "tasks.by_key", "tasks.changes", "tasks.clock", "tasks.count_needs_you", "tasks.delete", "tasks.dependencies.add", "tasks.dependencies.remove", "tasks.digest", "tasks.followers.remove", "tasks.get", "tasks.history", "tasks.index", "tasks.links.remove", "tasks.list", "tasks.my_work", "tasks.needs_you", "tasks.release", "tasks.restore", "tasks.rev", "tasks.snooze", "tasks.still_answer", "tasks.still_needed", "tasks.take", "tasks.unarchive",
  ]);
});
