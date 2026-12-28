// The chat of a goal was deleted for good (a fresh start, or its lead agent went): the goal lets go of it and goes on in a new one, so its lead is still reached.
import test from "node:test";
import assert from "node:assert/strict";
import { LEAD, host, labGoal, step, world } from "../fixtures/world.ts";
import type { World } from "../fixtures/world.ts";
import { consumers, hostCalls } from "../impl.ts";
import { addThread } from "../projections.ts";

// the row itself: goals.get names a chat only to who may open it
const chatOf = (w: World, goalId: string) => (w.db.all("SELECT thread_id FROM goals_goal WHERE id = ?", goalId)[0] as { thread_id: string | null }).thread_id;
const starts = (w: World) => w.state.calls.filter((c) => c.cap === "chat.start").map((c) => c.input);

test("a goal whose lead and chat are gone goes on with another lead in a new chat", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ plan: [step("a", "Remind Lab 7")] }));
  await w.chatErased(goal.threadId);
  hostCalls["goals.erase_agent"](w.ctx(host) as never, { agentId: LEAD, dry: false });
  assert.equal(chatOf(w, goal.id), null);
  await w.call("goals.update", { goalId: goal.id, leadAgentId: "agt_other" });
  const root = [...w.state.tasks.values()].find((t) => t.workingNotes["goal.root"] === "1");
  assert.deepEqual(root!.assigned, { kind: "agent", id: "agt_other" }, "its main task goes to the new lead");
  assert.equal(starts(w).length, 1, "a paused goal makes no chat yet");
  await w.call("goals.resume", { goalId: goal.id });
  const [first, second] = starts(w);
  assert.deepEqual(second!["agentIds"], ["agt_other"]);
  assert.notEqual(second!["idempotencyKey"], first!["idempotencyKey"], "the old key would answer with the deleted chat");
  assert.ok(chatOf(w, goal.id));
  assert.equal(w.woken().at(-1)!.payload["leadAgentId"], "agt_other");
});

test("a running goal gets a new chat by itself, once, however often the news is read", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal());
  await w.chatErased(goal.threadId);
  await w.chatErased(goal.threadId);
  assert.equal(chatOf(w, goal.id), null);
  await w.sweep();
  await w.sweep();
  assert.equal(starts(w).length, 2);
  assert.ok(chatOf(w, goal.id));
});

test("another chat that is deleted changes nothing, and the news is listened for", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal());
  await w.chatErased("thr_else");
  assert.equal(chatOf(w, goal.id), goal.threadId);
  assert.ok(consumers["goals.chat_erased"].on.includes("thread.erased"));
});

test("the chat of one of its tasks is deleted: the goal keeps its own chat and starts no new one", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal());
  addThread(w.db, goal.id, "thr_task", "task");
  await w.chatErased("thr_task");
  await w.sweep();
  assert.equal(chatOf(w, goal.id), goal.threadId);
  assert.equal(starts(w).length, 1);
});

test("a chat that could not be made is asked for again, also with another lead, and the goal says why it waits", async () => {
  for (const lead of ["agt_other", undefined]) {
    const w = world({ count: 10 });
    const { goal } = await w.call("goals.create", labGoal());
    await w.chatErased(goal.threadId);
    // as the server does it: a try that failed keeps its key, and the key is refused from then on
    const made = w.fake["chat.start"]!;
    const spent = new Map<unknown, string>();
    let broken = true;
    w.fake["chat.start"] = (i, who) => {
      const { idempotencyKey: key, ...rest } = i;
      const had = spent.get(key);
      const refuse = (message: string, reason?: string) => Object.assign(new Error(message), { error: { code: "validation.precondition_failed", message, details: { reason } } });
      if (had !== undefined) throw refuse("This key is spent.", had === JSON.stringify(rest) ? "may_have_taken_effect" : "idempotency_conflict");
      spent.set(key, JSON.stringify(rest));
      if (broken) throw refuse("That agent is not here.");
      return made(i, who);
    };
    await w.sweep();
    assert.equal(chatOf(w, goal.id), null);
    const said = () => w.db.all("SELECT text FROM goals_activity WHERE goal_id = ? AND kind = 'error'", goal.id).map((r) => (r as { text: string }).text);
    assert.deepEqual(said(), ["Vyre could not make the goal's chat, so its agent can not start yet. That agent is not here."]);
    broken = false;
    if (lead) await w.call("goals.update", { goalId: goal.id, leadAgentId: lead });
    await w.sweep();
    assert.ok(chatOf(w, goal.id), lead ?? "the same lead");
  }
});
