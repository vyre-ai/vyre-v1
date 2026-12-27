// A member gives an agent a job and it saves something of theirs. The agent belongs to somebody else, who can open neither the job nor what was read: the work is handed in, and nothing of it reaches that person.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, codeOf, reasonOf } from "../fixtures/db.ts";
import { alice, as, bob, bot, bot2, cara, newTask } from "../fixtures/seed.ts";
import { noteRead, takeReads } from "../../../host/src/seams/answer-reads.ts";
import { consumers } from "../impl.ts";
import { findTask } from "../projections.ts";

let n = 0;
/** Bob asks; the agents are Alice's. `shut` are the tasks and things closed to each person. */
function world(o: { known?: boolean } = {}) {
  const shut = new Map<string, Set<string>>([[alice.id, new Set(["rec_h"])], [bob.id, new Set()], [cara.id, new Set(["rec_h"])]]);
  const active = [alice.id, bob.id, cara.id];
  const h = harness({ closed: (who, r) => shut.get(who)?.has(r.id ?? "") === true, everyone: () => active });
  h.callee("chat.start", (i: { scopeId: string }) => ({ thread: { threadId: `thr_${i.scopeId.slice(4)}` } }));
  for (const c of ["threads.members.add", "threads.members.remove", "threads.add_agent", "threads.remove_agent"]) h.callee(c, () => ({}));
  h.callee("chat.post", () => ({ message: {} }));
  h.callee("threads.get", () => ({ thread: { kind: "chat", members: [{ kind: "person", id: bob.id }] } }));
  h.callee("access.principals.get", () => ({ principal: { name: "Someone", owner: alice.id } }));
  const chat = `thr_member${++n}`;
  const agent = (who = bot, thread = chat) => ({ id: who.id, kind: "agent" as const, actingFor: bob.id, thread });
  const read = (): void => {
    noteRead({ thread: chat, agent: bot.id, asker: bob.id, resource: { type: "record", id: "rec_h" } });
    takeReads(chat, bot.id, bob.id);
  };
  const close = (id: string, ...to: string[]): void => to.forEach((p) => shut.get(p)!.add(id));
  /** Bob's job for the agent. Nobody at all can open it while the door does not know it (`known: false`). */
  const job = async (extra: Record<string, unknown> = {}): Promise<string> => {
    const id = (await h.call("tasks.create", newTask({ assigned: bot, ...extra }), as(bob))).task.id as string;
    close(id, alice.id, cara.id, ...(o.known === false ? [bob.id] : []));
    return id;
  };
  const submit = (id: string) => h.call("tasks.submit", { taskId: id, summary: "Walk away at 310k" }, agent());
  const left = (id: string): unknown => active.splice(active.indexOf(id), 1);
  return { h, agent, read, job, submit, shut, close, left };
}
const refused = (e: unknown): boolean => codeOf(e) === "validation.precondition_failed" && reasonOf(e) === "not_open_to_everyone";

test("the agent hands in the job of a member, whose agent belongs to somebody who can not open it", async () => {
  const w = world();
  const id = await w.job();
  w.read();
  assert.equal((await w.submit(id)).next, "done");
});

test("somebody who can open the job and not what was read still stops it", async () => {
  const w = world();
  const id = await w.job();
  w.shut.get(cara.id)!.delete(id);
  w.read();
  await assert.rejects(w.submit(id), refused);
});

test("the owner of the agent counts when they can open the job, are on it themselves, or nobody knows yet who can", async () => {
  const opens = world();
  const one = await opens.job();
  opens.shut.get(alice.id)!.delete(one);
  opens.read();
  await assert.rejects(opens.submit(one), refused, "can open it");

  const on = world();
  const two = await on.job({ reviewer: alice });
  on.read();
  await assert.rejects(on.submit(two), refused, "reviews it");

  const unknown = world({ known: false });
  const three = await unknown.job();
  unknown.read();
  await assert.rejects(unknown.submit(three), refused, "not known");
});

test("a question, a block or a new title can reach the owner of the agent, so those are refused as before", async () => {
  const w = world();
  const id = await w.job();
  w.read();
  await assert.rejects(w.h.call("tasks.ask", { taskId: id, question: "Is 310k right?", to: alice }, w.agent()), refused);
  await assert.rejects(w.h.call("tasks.block", { taskId: id, reason: "310k is too low", by: alice }, w.agent()), refused);
  await assert.rejects(w.h.call("tasks.update", { taskId: id, title: "Walk away at 310k" }, w.agent()), refused);
});

test("what was handed in is not carried to the owner from a clean chat either", async () => {
  const w = world();
  const id = await w.job({ reviewer: bot2 });
  w.read();
  assert.equal((await w.submit(id)).next, "review");
  const clean = w.agent(bot2, "thr_clean");
  await assert.rejects(w.h.call("tasks.update", { taskId: id, title: "Walk away at 310k" }, clean), refused);
});

test("an agent reviews the job of a member with a note", async () => {
  const w = world();
  const id = await w.job({ reviewer: bot2 });
  w.read();
  await w.submit(id);
  assert.equal((await w.h.call("tasks.review", { taskId: id, verdict: "approve", note: "310k is right" }, w.agent(bot2, "thr_clean"))).next, "done");
});

/** Bob's job, made by a service for him: the only person the task itself names is then the owner of the agent. */
const madeByService = (w: ReturnType<typeof world>, id: string): unknown => w.h.db.run("UPDATE tasks_core SET created_by = ? WHERE id = ?", "svc_automations", id);
const sentBackOften = (w: ReturnType<typeof world>, id: string): unknown => w.h.db.run("UPDATE tasks_meta SET review_loops = 99 WHERE id = ?", id);
const seat = (w: ReturnType<typeof world>, id: string, slot: "assigned" | "reviewer"): string => findTask(w.h.db, id)![slot]!.id;
/** Somebody is gone, and the server tells the tasks. Alice owns the Space. */
const gone = (w: ReturnType<typeof world>, what: "tasks.agent_deleted" | "tasks.person_left", payload: Record<string, string>) => {
  w.h.callee("spaces.get", () => ({ space: { owner: alice.id } }));
  return consumers[what].run(w.h.ctxFor("tasks.assign", { id: "svc_host", kind: "service" }), { payload } as never);
};

test("sent back too often, the job does not go to somebody who may not open what it was made from", async () => {
  const w = world();
  const id = await w.job({ reviewer: bot2 });
  w.read();
  await w.submit(id);
  madeByService(w, id);
  sentBackOften(w, id);
  w.close("rec_h", bob.id);
  w.close(id, bob.id);
  await assert.rejects(w.h.call("tasks.review", { taskId: id, verdict: "send_back", fixes: ["Lower it"] }, as(bot2)), refused);
  assert.equal(seat(w, id, "reviewer"), bot2.id);
});

test("sent back too often, a job a service made goes to the person it was done for", async () => {
  const w = world();
  const id = await w.job({ reviewer: bot2 });
  w.read();
  await w.submit(id);
  madeByService(w, id);
  sentBackOften(w, id);
  assert.equal((await w.h.call("tasks.review", { taskId: id, verdict: "send_back", fixes: ["Lower it"] }, as(bot2))).next, "person");
  assert.equal(seat(w, id, "reviewer"), bob.id);
});

test("sent back too often by a service, the job does not go to somebody who may not open what it was made from", async () => {
  const w = world();
  const id = await w.job({ reviewer: bot2 });
  w.read();
  await w.submit(id);
  madeByService(w, id);
  sentBackOften(w, id);
  w.close("rec_h", bob.id);
  w.close(id, bob.id);
  const service = { id: "svc_automations", kind: "service" as const };
  await assert.rejects(w.h.call("tasks.review", { taskId: id, verdict: "send_back", fixes: ["Lower it"] }, service));
  assert.equal(seat(w, id, "reviewer"), bot2.id);
});

test("the agent that did the job is deleted: its place goes to the member, not to the owner of the agent", async () => {
  const w = world();
  const id = await w.job({ reviewer: bob });
  w.read();
  await w.submit(id);
  await gone(w, "tasks.agent_deleted", { agentId: bot.id });
  assert.equal(seat(w, id, "assigned"), bob.id);
});

test("the agent that reviews the job is deleted: its place goes to the member, not to the owner of the agent", async () => {
  const w = world();
  const id = await w.job({ reviewer: bot2 });
  w.read();
  await w.submit(id);
  await gone(w, "tasks.agent_deleted", { agentId: bot2.id });
  assert.equal(seat(w, id, "reviewer"), bob.id);
});

test("a member's job with nothing closed in it goes to the member too: the owner of the agent can not open it", async () => {
  const w = world();
  const id = await w.job();
  await gone(w, "tasks.agent_deleted", { agentId: bot.id });
  assert.equal(seat(w, id, "assigned"), bob.id);
});

test("a job a service made for the member, with nothing closed in it, goes to the member both ways", async () => {
  const w = world();
  const made = async (): Promise<string> => {
    const id = await w.job({ reviewer: bot2 });
    await w.submit(id);
    madeByService(w, id);
    w.h.db.run("UPDATE tasks_core SET created_for = ? WHERE id = ?", bob.id, id);
    return id;
  };
  const deleted = await made();
  await gone(w, "tasks.agent_deleted", { agentId: bot2.id });
  assert.equal(seat(w, deleted, "reviewer"), bob.id);
  const often = await made();
  sentBackOften(w, often);
  await w.h.call("tasks.review", { taskId: often, verdict: "send_back", fixes: ["Lower it"] }, as(bot2));
  assert.equal(seat(w, often, "reviewer"), bob.id);
});

test("nobody may have the closed words: the place of the deleted agent goes to nobody", async () => {
  const w = world();
  const id = await w.job({ reviewer: bot2 });
  w.read();
  await w.submit(id);
  madeByService(w, id);
  w.close("rec_h", bob.id);
  w.close(id, bob.id);
  await gone(w, "tasks.agent_deleted", { agentId: bot2.id });
  assert.equal(seat(w, id, "reviewer"), bot2.id);
});

test("the member left before the agent is deleted: its place does not go to somebody who is no longer here", async () => {
  const w = world();
  const id = await w.job({ reviewer: bot2 });
  w.read();
  await w.submit(id);
  w.left(bob.id);
  await gone(w, "tasks.agent_deleted", { agentId: bot2.id });
  assert.equal(seat(w, id, "reviewer"), bot2.id);
});

test("the member leaves: the place does not go to the owner of the agent, who may not have the words", async () => {
  const w = world();
  const id = await w.job({ reviewer: bob });
  w.read();
  await w.submit(id);
  await gone(w, "tasks.person_left", { personId: bob.id });
  assert.equal(seat(w, id, "reviewer"), bob.id);
});
