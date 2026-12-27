// Who gave a job decides who may open the job's task: only the server says it, when the task is made, and nobody changes or removes it afterwards.
import test from "node:test";
import assert from "node:assert/strict";
import { codeOf, harness } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, as, bob, bot, newTask } from "../fixtures/seed.ts";

const room = (): Harness => harness({ authorize: () => true });

const giverOf = (h: Harness, taskId: string): unknown => {
  const row = h.db.all("SELECT working_notes FROM tasks_meta WHERE id = ?", taskId)[0] as { working_notes: string | null };
  return (JSON.parse(row.working_notes ?? "{}") as Record<string, unknown>)["job.giver"];
};

/** A task as the engine makes it for a job Alice gave. */
async function job(h: Harness): Promise<string> {
  const { task } = await h.call("tasks.create", newTask({ assigned: bot, notes: { "job.giver": alice.id } }), { ...as(alice), callerModule: "engine" } as never);
  assert.equal(giverOf(h, task.id), alice.id, "the server says who gave it");
  return task.id as string;
}

test("a caller who makes a task cannot name somebody else as the one who gave the job", async () => {
  for (const who of [as(bob), as(bot, { actingFor: bob.id }), { ...as(bob), callerModule: "flows" }]) {
    const h = room();
    const { task } = await h.call("tasks.create", newTask({ notes: { "job.giver": alice.id } }), who as never);
    assert.equal(giverOf(h, task.id), undefined, JSON.stringify(who));
  }
});

test("who gave a job is never changed", async () => {
  const h = room();
  const taskId = await job(h);
  for (const who of [as(alice), as(bob), as(bot, { actingFor: alice.id })]) {
    await assert.rejects(
      h.call("tasks.working_notes.set", { taskId, key: "job.giver", value: bob.id }, who),
      (e) => codeOf(e) === "validation.field_locked",
      who.id,
    );
    assert.equal(giverOf(h, taskId), alice.id);
  }
});

test("who gave a job is never removed", async () => {
  const h = room();
  const taskId = await job(h);
  for (const who of [as(alice), as(bob), as(bot, { actingFor: alice.id })]) {
    await assert.rejects(
      h.call("tasks.working_notes.delete", { taskId, key: "job.giver" }, who),
      (e) => codeOf(e) === "validation.field_locked",
      who.id,
    );
    assert.equal(giverOf(h, taskId), alice.id);
  }
});
