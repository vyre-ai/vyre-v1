// A helper that stopped has a card with two buttons. Start again starts it in its own chat, once for each card; Leave it leaves it.
import test from "node:test";
import assert from "node:assert/strict";
import { DOER, MIN, OWNER, scene, task } from "./baton-scene.ts";
import { onTaskEvent, onTurnEnded } from "../handlers/task-baton.ts";
import type { BatonTask } from "../handlers/task-baton.ts";

const CHAT = "thr_t1";

/** A helper whose turn failed and whose card a person has. `press` closes a card as that person would. */
async function stopped() {
  const s = scene(task({ workerThread: CHAT, workingNotes: { "worker.kind": "helper" } }));
  await s.wake();
  const cards = new Map<string, BatonTask>();
  const host = {
    ...s.host,
    call: async (cap: string, input: unknown, as?: string) => {
      const card = cap === "tasks.get" ? cards.get(String((input as { taskId?: string }).taskId)) : undefined;
      return card ? { task: card } : s.host.call(cap, input, as);
    },
  };
  const fails = async () => {
    await onTurnEnded(s.h.ctx, host, s.engine, { type: "turn.failed", threadId: CHAT, agentId: DOER, code: "provider.rate_limited" } as never);
    s.h.advance(31 * MIN);
    await s.sweep();
    return s.sent.filter((c) => c.cap === "tasks.create").length;
  };
  const press = (id: string, state: "done" | "canceled", notes?: Record<string, string>) => {
    const made = s.sent.filter((c) => c.cap === "tasks.create").at(-1)!.input;
    cards.set(id, { ...task(), id, kind: "unblock", state, assigned: { kind: "person", id: OWNER }, parentTaskId: s.task.id, workingNotes: notes ?? (made.notes as Record<string, string>) });
    return onTaskEvent(s.h.ctx, host, s.engine, { name: "task.transitioned", payload: { taskId: id } });
  };
  return { s, fails, press };
}

test("Start again starts a stopped helper in its own chat, once", async () => {
  const { s, fails, press } = await stopped();
  assert.equal(await fails(), 1, "the person has the card");
  assert.deepEqual(await press("tsk_card1", "done"), [DOER]);
  await s.settle();
  assert.ok(s.engine.agents(CHAT).length > 0, "its own chat is open");
  assert.deepEqual(await press("tsk_card1", "done"), [], "the same press read twice starts it once");
});

test("a helper that stops again gets a new card, and that one starts it too", async () => {
  const { s, fails, press } = await stopped();
  await fails();
  await press("tsk_card1", "done");
  await s.settle();
  assert.equal(await fails(), 2, "a second card");
  assert.deepEqual(await press("tsk_card2", "done"), [DOER]);
});

test("Leave it leaves the helper stopped", async () => {
  const { fails, press } = await stopped();
  await fails();
  assert.deepEqual(await press("tsk_card1", "canceled"), []);
});

test("another card under the same work does not start the helper a second time", async () => {
  const { fails, press } = await stopped();
  await fails();
  assert.deepEqual(await press("tsk_other", "done", {}), []);
});
