// An agent that read something in a chat can not pass it on in a task to somebody who may not open it (guard's next-answer finding).
import test from "node:test";
import assert from "node:assert/strict";
import { harness, codeOf } from "../fixtures/db.ts";
import { alice, bob, cara, bot, finance, newTask, support } from "../fixtures/seed.ts";
import { noteRead, takeReads } from "../../../host/src/seams/answer-reads.ts";

function world() {
  // Alice is alone with the agent in these chats
  const h = harness({ closed: (id, r) => id === bob.id && r.id === "rec_h", everyone: () => [alice.id, bob.id, cara.id] });
  h.callee("chat.start", (i: { scopeId: string }) => ({ thread: { threadId: `thr_${i.scopeId.slice(4)}` } }));
  h.callee("threads.get", () => ({ thread: { kind: "chat", members: [{ kind: "person", id: alice.id }] } }));
  h.callee("threads.members.add", () => ({}));
  h.callee("threads.add_agent", () => ({}));
  h.callee("chat.post", () => ({ message: {} }));
  h.callee("access.principals.get", () => ({ principal: { name: "Someone", owner: alice.id } }));
  return h;
}
const forA = (thread: string) => ({ id: bot.id, kind: "agent" as const, actingFor: alice.id, thread });
/** the agent reads the record in one turn, and that turn ends */
const readEarlier = (thread: string): void => {
  noteRead({ thread, agent: bot.id, asker: alice.id, resource: { type: "record", id: "rec_h" } });
  takeReads(thread, bot.id, alice.id);
};
const make = (h: ReturnType<typeof world>, thread: string, assigned: unknown) =>
  h.call("tasks.create", newTask({ title: "Walk away at 310k", assigned }), forA(thread));

test("a task for someone who may not open what the agent read earlier in the chat is not made", async () => {
  const h = world();
  readEarlier("thr_1");
  await assert.rejects(make(h, "thr_1", bob), (e) => codeOf(e) === "validation.precondition_failed");
});

test("a task for the person asking, or for someone who may open it, is made, and so is one from a new chat", async () => {
  const h = world();
  readEarlier("thr_2");
  assert.ok((await make(h, "thr_2", alice)).task.id);
  assert.ok((await make(h, "thr_2", cara)).task.id);
  assert.ok((await make(h, "thr_3", bob)).task.id);
});

test("a task for a group or a role is not made from anything not open to the whole chat: nobody can say who is in it", async () => {
  const h = world();
  readEarlier("thr_4");
  for (const to of [support, finance]) await assert.rejects(make(h, "thr_4", to), (e) => codeOf(e) === "validation.precondition_failed");
  assert.ok((await make(h, "thr_5", support)).task.id, "from a new chat it is made");
});
