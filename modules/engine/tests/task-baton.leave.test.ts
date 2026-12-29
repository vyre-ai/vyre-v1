// The card of an agent that stopped: Start again starts it, Leave it leaves it, also after a restart. A block an agent raised itself still tells the agent the no.
import test from "node:test";
import assert from "node:assert/strict";
import { DOER, MIN, OWNER, scene, task } from "./baton-scene.ts";
import { onTaskEvent, resumeTasks, sweepBaton } from "../handlers/task-baton.ts";
import type { BatonTask } from "../handlers/task-baton.ts";

/** The work, and the card a person closed, as the server would give them. */
async function closed(state: "done" | "canceled", notes: (made: Record<string, string>) => Record<string, string>) {
  const s = scene(task());
  await s.wake();
  await s.settle();
  s.h.advance(31 * MIN);
  assert.deepEqual(await s.sweep(), [s.task.id], "the person has the card");
  const made = s.sent.find((c) => c.cap === "tasks.create")!.input;
  const card: BatonTask = { ...task(), id: "tsk_card", kind: "unblock", state, assigned: { kind: "person", id: OWNER }, parentTaskId: s.task.id, workingNotes: notes(made.notes as Record<string, string>) };
  const host = {
    ...s.host,
    call: async (cap: string, input: unknown, as?: string) => {
      if (cap === "tasks.get" && (input as { taskId?: string }).taskId === card.id) return { task: card };
      if (cap === "tasks.list") return { tasks: [s.task] };
      return s.host.call(cap, input, as);
    },
  };
  const press = () => onTaskEvent(s.h.ctx, host, s.engine, { name: "task.transitioned", payload: { taskId: card.id } });
  return { s, host, press };
}

test("Leave it leaves the agent stopped: now, when the job is looked at again, and after a restart", async () => {
  const { s, host, press } = await closed("canceled", (n) => n);
  assert.deepEqual(await press(), []);
  assert.deepEqual(await onTaskEvent(s.h.ctx, host, s.engine, { name: "task.ready", payload: { taskId: s.task.id } }), []);
  assert.deepEqual(await resumeTasks(s.h.ctx, host, s.engine), []);
  s.h.advance(24 * 60 * MIN);
  assert.deepEqual(await sweepBaton(s.h.ctx, host, s.engine), [], "and the card does not come back");
});

test("Start again starts it, once", async () => {
  const { press } = await closed("done", (n) => n);
  assert.deepEqual(await press(), [DOER]);
  assert.deepEqual(await press(), []);
});

test("a block the agent raised itself still wakes it with the no", async () => {
  const { press } = await closed("canceled", () => ({}));
  assert.deepEqual(await press(), [DOER]);
});

test("the card names the agent and the job, and has the two buttons", async () => {
  const { s } = await closed("done", (n) => n);
  const made = s.sent.find((c) => c.cap === "tasks.create")!.input;
  assert.equal(made.title, 'Nova stopped before "Draft the letter" was finished.');
  assert.equal(made.summary, undefined, "no reason is known, so none is said");
  assert.deepEqual((made.actions as { key: string; label: string }[]).map((a) => [a.key, a.label]), [["resolved", "Start again"], ["cannot", "Leave it"]]);
});

test("an agent the reader may not see is not named", async () => {
  const s = scene(task(), { hidden: true });
  await s.wake();
  await s.settle();
  s.h.advance(31 * MIN);
  await s.sweep();
  assert.equal(s.sent.find((c) => c.cap === "tasks.create")!.input.title, 'An agent stopped before "Draft the letter" was finished.');
});
