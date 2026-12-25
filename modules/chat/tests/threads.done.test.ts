// Done and reopened (2.0 threads and data, slice T5): who closed it and how, a question held against a person's close but not against finished work, and a write into a done thread of a project reopening it.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { threadBy } from "../projections.ts";
import { DANA, INTAKE, assertEventsConform, failure, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
let n = 0;
const k = () => `k${++n}`;
function world() {
  return harness({
    calls: {
      "projects.get": (i) => ({ project: { projectId: i["projectId"], recordId: "rec_alpha" } }),
      "projects.members.list": () => ({ members: [] }),
    },
  });
}
async function mk(hn: Harness, projectId?: string) {
  const { thread } = await h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: k(), ...(projectId ? { projectId } : {}) });
  return thread.threadId as string;
}

test("a person's close says who and how; the event carries both", async () => {
  const hn = world();
  const id = await mk(hn, "prj_alpha");
  hn.clear();
  const r = await h["threads.close"]!(hn.ctx, { threadId: id });
  assert.equal(r.thread.closedHow, "person");
  assert.equal(r.thread.closedBy, DANA);
  assert.deepEqual(hn.named("thread.closed")[0]!.payload, { threadId: id, by: DANA, how: "person" });
  assert.deepEqual(assertEventsConform(hn), []);
});

test("a question still open holds back a person's close, and does not hold back finished work", async () => {
  const hn = world();
  const id = await mk(hn, "prj_alpha");
  hn.seedQuestion(id, { mode: "free" });
  assert.equal(await failure(() => h["threads.close"]!(hn.ctx, { threadId: id })), "validation.bad_input");
  assert.equal(await failure(() => h["threads.close"]!(hn.ctx, { threadId: id, how: "person" })), "validation.bad_input");
  const r = await h["threads.close"]!(hn.agent(INTAKE, DANA), { threadId: id, how: "work_done" });
  assert.equal(r.thread.closedHow, "work_done");
  assert.equal(r.thread.closedBy, INTAKE);
});

test("an agent cannot close a thread as a person's own choice; its default is work done", async () => {
  const hn = world();
  const id = await mk(hn);
  assert.equal(await failure(() => h["threads.close"]!(hn.agent(INTAKE, DANA), { threadId: id, how: "person" })), "validation.bad_input");
  assert.equal(threadBy(hn.db, id)!.closedAt, undefined, "nothing was written");
  const r = await h["threads.close"]!(hn.agent(INTAKE, DANA), { threadId: id });
  assert.equal(r.thread.closedHow, "work_done");
});

test("writing into a done thread of a project opens it again, and says it was a write", async () => {
  const hn = world();
  const id = await mk(hn, "prj_alpha");
  await h["threads.close"]!(hn.ctx, { threadId: id });
  hn.clear();
  await h["chat.post"]!(hn.ctx, { threadId: id, body: "one more thing", idempotencyKey: k() });
  const t = threadBy(hn.db, id)!;
  assert.deepEqual([t.closedAt, t.closedBy, t.closedHow], [undefined, undefined, undefined]);
  assert.deepEqual(hn.named("thread.reopened").map((e) => e.payload), [{ threadId: id, by: "write" }]);
  assert.deepEqual(assertEventsConform(hn), []);
});

test("a chat on its own that is done still asks to be reopened first, as it always did", async () => {
  const hn = world();
  const id = await mk(hn);
  await h["threads.close"]!(hn.ctx, { threadId: id });
  assert.equal(await failure(() => h["chat.post"]!(hn.ctx, { threadId: id, body: "hi", idempotencyKey: k() })), "validation.bad_input");
});

test("reopen says by whom: a person, or the woken work of an agent", async () => {
  const hn = world();
  const a = await mk(hn, "prj_alpha");
  await h["threads.close"]!(hn.ctx, { threadId: a });
  hn.clear();
  await h["threads.reopen"]!(hn.ctx, { threadId: a });
  assert.deepEqual(hn.named("thread.reopened")[0]!.payload, { threadId: a, by: "person" });
  await h["threads.close"]!(hn.agent(INTAKE, DANA), { threadId: a });
  hn.clear();
  await h["threads.reopen"]!(hn.agent(INTAKE, DANA), { threadId: a });
  assert.deepEqual(hn.named("thread.reopened")[0]!.payload, { threadId: a, by: "wake" });
});

test("a done thread says what came out of it, on one line, and an opened one no longer does", async () => {
  const hn = world();
  const id = await mk(hn, "prj_alpha");
  const r = await h["threads.close"]!(hn.agent(INTAKE, DANA), { threadId: id, result: " Hotel booked\u202E\n for 340 euro " });
  assert.equal(r.thread.result, "Hotel booked for 340 euro");
  assert.equal(threadBy(hn.db, id)!.result, "Hotel booked for 340 euro");
  await h["threads.reopen"]!(hn.ctx, { threadId: id });
  assert.equal(threadBy(hn.db, id)!.result, undefined);
  const empty = await h["threads.close"]!(hn.ctx, { threadId: id, result: " \n " });
  assert.equal("result" in empty.thread, false, "nothing said is nothing shown");
});
