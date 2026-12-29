// The work in a task's own chat is the money of the goal the task works for. The goal keeps the list of its tasks; a note on a task never decides it.
import test from "node:test";
import assert from "node:assert/strict";
import { OWNER, labGoal, world } from "../fixtures/world.ts";
import type { Caller, World } from "../fixtures/world.ts";
import { addTask } from "../projections.ts";

const host: Caller = { id: "svc_host", kind: "service" };
const code = (e: unknown): string => String((e as { error?: { code?: string } }).error?.code);
type Fake = Parameters<World["state"]["tasks"]["set"]>[1];

async function planned(): Promise<{ w: World; task: (id: string, parentTaskId?: string, notes?: Record<string, string>) => void }> {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ projectId: "prj_1" }));
  const task = (id: string, parentTaskId?: string, notes: Record<string, string> = {}): void =>
    void w.state.tasks.set(id, { id, kind: "work", title: id, state: "todo", workingNotes: notes, createdBy: OWNER, ...(parentTaskId ? { parentTaskId } : {}) } as Fake);
  task("tsk_plan");
  addTask(w.db, goal.id, "tsk_plan", "plan");
  return { w, task };
}

test("a task of a goal, and a task two levels below it, are the goal's project's", async () => {
  const { w, task } = await planned();
  task("tsk_child", "tsk_plan");
  task("tsk_grandchild", "tsk_child");
  for (const taskId of ["tsk_plan", "tsk_child", "tsk_grandchild"]) assert.deepEqual(await w.call("goals.of_task", { taskId }, host), { projectId: "prj_1" }, taskId);
});

test("a task of no goal has no project, also when its note names a goal, and a deleted task has none", async () => {
  const { w, task } = await planned();
  const goalId = (await w.call("goals.list", {})).goals[0].id;
  task("tsk_loose", undefined, { "goal.id": goalId });
  assert.deepEqual(await w.call("goals.of_task", { taskId: "tsk_loose" }, host), {});
  assert.deepEqual(await w.call("goals.of_task", { taskId: "tsk_deleted" }, host), {});
});

test("tasks that name each other as parent end the search", async () => {
  const { w, task } = await planned();
  task("tsk_a", "tsk_b");
  task("tsk_b", "tsk_a");
  assert.deepEqual(await w.call("goals.of_task", { taskId: "tsk_a" }, host), {});
});

test("who may not read the task learns nothing, not even of a task that is the goal's", async () => {
  const { w } = await planned();
  w.state.tasks.delete("tsk_plan"); // to this reader the task does not exist
  for (const who of [{ id: OWNER, kind: "person" }, { id: "svc_0123456789abcdef0123456789abcdef", kind: "service", depth: 1 }] as Caller[])
    await assert.rejects(w.call("goals.of_task", { taskId: "tsk_plan" }, who), (e) => code(e) === "validation.not_found", who.id);
});
