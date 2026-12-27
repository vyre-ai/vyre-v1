// A "stopped" card made before it noted its chat still names it, so the screen can put "Open the chat" on it; never to someone who may not open that chat.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, bot, newTask, owner } from "../fixtures/seed.ts";

const OLD = "The agent doing it stopped 1735 minutes ago without passing the task on. Read the chat to see why, then press \"Done, continue\" to start it again.";
const card = async (h: Harness, mayOpen: boolean): Promise<Record<string, string> | undefined> => {
  h.callee("threads.get", () => { if (!mayOpen) throw new Error("not yours"); return {}; });
  const work = (await h.call("tasks.create", newTask({ assigned: bot }), { id: owner.id })).task.id as string;
  h.db.run("UPDATE tasks_core SET worker_thread = ? WHERE id = ?", "thr_old", work);
  const id = (await h.call("tasks.create", newTask({ kind: "unblock", assigned: alice, parentTaskId: work, summary: OLD }), { id: owner.id })).task.id as string;
  const out = (await h.call("tasks.needs_you", {}, { id: alice.id })) as { items: { task: { id: string; workingNotes?: Record<string, string> } }[] };
  return out.items.find((i) => i.task.id === id)?.task.workingNotes;
};

test("an old stopped card names the chat its work was done in", async () => {
  assert.equal((await card(harness({ authorize: () => true }), true))?.["thread"], "thr_old");
});

test("it does not name that chat to someone who may not open it", async () => {
  assert.equal((await card(harness({ authorize: () => true }), false))?.["thread"], undefined);
});
