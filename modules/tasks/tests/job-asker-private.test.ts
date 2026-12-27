// The task of a job says the job's title and brief, so wherever it is moved it is its giver's alone: also one an agent made inside the job, and one from before the task stored who gave it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { ResourceRow } from "../../../kernel/src/authorize/index.ts";
import { taskMove, taskPlacesOf } from "../../../host/src/gateway/task-home.ts";
import { harness } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, as, bot, newTask } from "../fixtures/seed.ts";

const CHAT = "thr_chat";
const JOB = "thr_job";
const TITLE = "Count the invoices";

/** The tasks tables, and the chat a job was given in with the job's own chat under it, as the person who gave it. */
function room(): Harness {
  const h = harness({ authorize: () => true });
  h.sqlite.exec(readFileSync(new URL("../../chat/migrations/0001_chat.sql", import.meta.url), "utf8"));
  const thread = "INSERT INTO chat_thread (id, kind, starter, parentThreadId, title) VALUES (?, ?, ?, ?, ?)";
  h.db.run(thread, CHAT, "chat", "usr_owner", null, "Team");
  h.db.run(thread, JOB, "helper", alice.id, CHAT, TITLE);
  return h;
}

/** Where the task goes when something about it moves, from a place the whole project reads. */
function moved(h: Harness, taskId: string): ResourceRow | null {
  const row: ResourceRow = { id: taskId, type: "task", parent_id: "prj_shared", owner_id: "usr_owner", label: 0, holds: 0 } as ResourceRow;
  return taskMove(taskPlacesOf(h.db, () => true), (id) => (id === taskId ? row : undefined), taskId);
}

function onlyTheGivers(h: Harness, taskId: string): void {
  const to = moved(h, taskId);
  assert.ok(to, "it is moved out of where others read it");
  assert.deepEqual({ parent: to.parent_id, owner: to.owner_id }, { parent: null, owner: alice.id });
}

test("the task of a job that is moved stays with the person who gave the job", async () => {
  const h = room();
  const { task } = await h.call(
    "tasks.create",
    newTask({ title: TITLE, assigned: bot, source: { kind: "chat", id: CHAT }, notes: { "job.giver": alice.id } }),
    { ...as(alice), callerModule: "engine" } as never,
  );
  onlyTheGivers(h, task.id);
});

test("a task an agent makes inside a job's chat is the job giver's too", async () => {
  const h = room();
  const { task } = await h.call("tasks.create", newTask({ title: "Ask about invoice 7", source: { kind: "chat", id: JOB } }), as(bot, { actingFor: alice.id }));
  onlyTheGivers(h, task.id);
});

test("a job's task from before it stored who gave it is the giver's, found by the job's chat", async () => {
  const h = room();
  const { task } = await h.call(
    "tasks.create",
    newTask({ title: TITLE, assigned: bot, source: { kind: "chat", id: CHAT }, notes: { "worker.kind": "crew" } }),
    { ...as(alice), callerModule: "engine" } as never,
  );
  h.db.run("UPDATE tasks_core SET worker_thread = ? WHERE id = ?", JOB, task.id);
  onlyTheGivers(h, task.id);
});
