// threads.start, threads.continue_from and threads.move with a null project (2.0 threads and data, slice T2): a thread belongs to a project or to nobody, a reference to a message leaves one quiet line and copies nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { lastMessages, threadBy } from "../projections.ts";
import { DANA, INTAKE, LEO, MAYA, assertEventsConform, failure, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
let n = 0;
const PRJ = "prj_alpha";
const REC = "rec_alpha";

function world(allow = true) {
  return harness({
    calls: {
      "projects.get": (i) => ({ project: { projectId: i["projectId"], recordId: REC } }),
      "projects.members.list": () => ({
        members: [
          { principal: DANA, role: "lead", kind: "person" },
          { principal: MAYA, role: "member", kind: "person" },
          { principal: "usr_priya", role: "member", kind: "person" },
          { principal: INTAKE, role: "member", kind: "agent" },
        ],
      }),
      "access.check": () => ({ decision: { effect: allow ? "allow" : "deny" } }),
    },
  });
}
const start = (ctx: Harness["ctx"], input: Record<string, unknown>) =>
  h["threads.start"]!(ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: `s${++n}`, ...input });

test("a thread started in a project belongs to it, open to its people, and says so in its event", async () => {
  const hn = world();
  const { thread } = await start(hn.ctx, { projectId: PRJ, title: "Launch copy" });
  assert.equal(thread.projectId, PRJ);
  assert.equal(thread.reach, "project");
  assert.equal(threadBy(hn.db, thread.threadId)!.recordId, REC, "the record stays beside it for the screens of 1.0");
  assert.equal(hn.named("thread.started")[0]!.payload["projectId"], PRJ);
  assert.deepEqual(assertEventsConform(hn), []);
});

test("a thread started on its own has no project and no reach", async () => {
  const hn = world();
  const { thread } = await start(hn.ctx, {});
  assert.equal(thread.projectId, undefined);
  assert.equal(thread.reach, undefined);
  assert.equal(hn.named("thread.started")[0]!.payload["projectId"], undefined);
});

test("the older name starts the same way", async () => {
  const hn = world();
  const { thread } = await h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: "old" });
  assert.equal(thread.projectId, undefined);
});

test("a person who may not add to the project cannot start a thread in it, and nothing is written", async () => {
  const hn = world(false);
  assert.equal(await failure(() => start(hn.ctx, { projectId: PRJ })), "permission.role_lacks_permission");
  assert.equal(hn.rows("SELECT id FROM chat_thread").length, 0);
});

test("a piece of the Plan has one thread, the task chat, inside the project", async () => {
  const hn = world();
  const a = await start(hn.ctx, { projectId: PRJ, pieceId: "tsk_one" });
  assert.equal(a.thread.scopeType, "task");
  assert.equal(a.thread.scopeId, "tsk_one");
  assert.equal(a.thread.projectId, PRJ);
  const b = await start(hn.ctx, { projectId: PRJ, pieceId: "tsk_one" });
  assert.equal(b.thread.threadId, a.thread.threadId);
  assert.equal(await failure(() => start(hn.ctx, { pieceId: "tsk_two", scopeType: "task", scopeId: "tsk_two" })), "validation.bad_input");
});

test("narrowed to some people: they are recorded by id, and only people of the project may be named", async () => {
  const hn = world();
  const { thread } = await start(hn.ctx, { projectId: PRJ, reach: "people", people: [MAYA] });
  assert.equal(thread.reach, "people");
  assert.deepEqual(thread.members.map((m: Loose) => m.id).sort(), [DANA, MAYA].sort());
  assert.equal(await failure(() => start(hn.ctx, { projectId: PRJ, reach: "people", people: [LEO] })), "validation.bad_input", "Leo is not on the project");
  assert.equal(await failure(() => start(hn.ctx, { reach: "people", people: [MAYA] })), "validation.bad_input", "nothing to narrow without a project");
});

test("one thread with two people and two agents: everyone in one place, all checked against the project", async () => {
  const hn = world();
  const { thread } = await start(hn.ctx, { projectId: PRJ, agentIds: [INTAKE, "agt_drafter"], people: [MAYA, "usr_priya"], title: "Launch" });
  assert.equal(thread.reach, "project");
  assert.deepEqual(thread.members.map((m: Loose) => m.id).sort(), [DANA, MAYA, "usr_priya"].sort());
  assert.deepEqual(thread.agents.map((a: Loose) => [a.agentId, a.mode]), [[INTAKE, "lead"], ["agt_drafter", "listen"]]);
  assert.equal(await failure(() => start(hn.ctx, { projectId: PRJ, people: [MAYA, LEO] })), "validation.bad_input", "Leo is not on the project");
  assert.equal(await failure(() => start(hn.ctx, { people: [MAYA] })), "validation.bad_input", "no project, no reach to check against");
});

test("from a message: the new thread names it, the source gets one quiet line, nothing is copied", async () => {
  const hn = world();
  const src = (await start(hn.ctx, { projectId: PRJ, title: "Main" })).thread;
  const msg = (await h["chat.post"]!(hn.ctx, { threadId: src.threadId, body: "Pricing idea", idempotencyKey: "p1" })).message;
  const before = lastMessages(hn.db, src.threadId).length;
  hn.clear();
  const { thread } = await start(hn.ctx, { projectId: PRJ, title: "Pricing", from: { threadId: src.threadId, messageId: msg.messageId } });
  assert.equal(thread.parentThreadId, src.threadId);
  assert.equal(thread.parentMessageId, msg.messageId);
  assert.equal(hn.rows("SELECT id FROM chat_message WHERE thread = ?", thread.threadId).length, 0, "nothing was copied");
  const after = lastMessages(hn.db, src.threadId);
  assert.equal(after.length, before + 1);
  assert.equal(after[after.length - 1]!.kind, "system");
  assert.equal(after[after.length - 1]!.body, "The talk carries on in Pricing.");
  assert.equal(hn.named("message.received").length, 1, "the line is the only message written");
  assert.equal(hn.named("message.received")[0]!.subject, src.threadId);
  assert.equal(await failure(() => start(hn.person(LEO), { projectId: PRJ, from: { threadId: src.threadId, messageId: msg.messageId } })), "validation.not_found", "a message nobody may speak in is not found");
});

test("continue_from makes a listed thread of the same project and leaves its line", async () => {
  const hn = world();
  const src = (await start(hn.ctx, { projectId: PRJ, title: "Main" })).thread;
  const msg = (await h["chat.post"]!(hn.ctx, { threadId: src.threadId, body: "Side topic", idempotencyKey: "p2" })).message;
  hn.clear();
  const { thread } = await h["threads.continue_from"]!(hn.ctx, { threadId: src.threadId, messageId: msg.messageId, title: "Side" });
  assert.equal(thread.projectId, PRJ);
  assert.equal(thread.listed, true);
  assert.equal(thread.parentMessageId, msg.messageId);
  assert.deepEqual(thread.agents.map((a: Loose) => a.agentId), [INTAKE]);
  assert.deepEqual(hn.names(), ["message.received", "thread.started", "thread.updated"]);
  assert.deepEqual(assertEventsConform(hn), []);
  const narrow = await h["threads.continue_from"]!(hn.ctx, { threadId: src.threadId, messageId: msg.messageId, reach: "people" });
  assert.equal(narrow.thread.reach, "people");
  assert.equal(await failure(() => h["threads.continue_from"]!(hn.ctx, { threadId: src.threadId, messageId: "msg_nope" })), "validation.not_found");
});

test("a chat moves into a project and out again; the record goes with it", async () => {
  const hn = world();
  const { thread } = await start(hn.ctx, {});
  const into = await h["threads.move"]!(hn.ctx, { threadId: thread.threadId, projectId: PRJ });
  assert.equal(into.thread.projectId, PRJ);
  assert.equal(threadBy(hn.db, thread.threadId)!.recordId, REC);
  const out = await h["threads.move"]!(hn.ctx, { threadId: thread.threadId, projectId: null });
  assert.equal(out.thread.projectId, undefined);
  assert.equal(threadBy(hn.db, thread.threadId)!.recordId, undefined);
  assert.deepEqual(hn.named("thread.updated").map((e) => e.payload["fields"]), [["projectId", "recordId"], ["projectId", "recordId"]]);
  const again = await h["threads.move"]!(hn.ctx, { threadId: thread.threadId, projectId: null });
  assert.equal(again.thread.projectId, undefined);
  assert.equal(hn.named("thread.updated").length, 2, "taking out what is not in does nothing");
});

test("a chat moved into a project reads that project as its scope, and loses it moving out; another scope is left alone", async () => {
  const hn = world();
  const { thread } = await start(hn.ctx, {});
  const before = (await h["threads.get"]!(hn.ctx, { threadId: thread.threadId })).thread;
  assert.deepEqual([before.scopeType, before.scopeId], [undefined, undefined]);
  await h["threads.move"]!(hn.ctx, { threadId: thread.threadId, projectId: PRJ });
  const into = (await h["threads.get"]!(hn.ctx, { threadId: thread.threadId })).thread;
  assert.deepEqual([into.scopeType, into.scopeId, into.projectId], ["project", PRJ, PRJ], "the scope is the project");
  assert.equal(hn.rows("SELECT reach FROM chat_thread WHERE id = ?", thread.threadId)[0]!["reach"], "people", "a chat that was private stays with its people when it moves in");
  await h["threads.move"]!(hn.ctx, { threadId: thread.threadId, projectId: null });
  const out = (await h["threads.get"]!(hn.ctx, { threadId: thread.threadId })).thread;
  assert.deepEqual([out.scopeType, out.scopeId, out.projectId], [undefined, undefined, undefined]);
  // a goal chat (a plain chat with the goal as its scope) keeps the goal, in and out
  const task = await start(hn.ctx, {});
  hn.db.run("UPDATE chat_thread SET scopeType = ?, scopeId = ? WHERE id = ?", "goal", "gol_one", task.thread.threadId);
  await h["threads.move"]!(hn.ctx, { threadId: task.thread.threadId, projectId: PRJ });
  const kept = (await h["threads.get"]!(hn.ctx, { threadId: task.thread.threadId })).thread;
  assert.deepEqual([kept.scopeType, kept.scopeId, kept.projectId], ["goal", "gol_one", PRJ]);
  await h["threads.move"]!(hn.ctx, { threadId: task.thread.threadId, projectId: null });
  assert.equal((await h["threads.get"]!(hn.ctx, { threadId: task.thread.threadId })).thread.scopeType, "goal");
});

test("a chat moved into a project is not opened to its people, a thread started there keeps its reach, and moving between projects narrows an open one", async () => {
  const hn = world();
  const moved = (await start(hn.ctx, {})).thread.threadId as string;
  await h["threads.move"]!(hn.ctx, { threadId: moved, projectId: PRJ });
  const started = (await start(hn.ctx, { projectId: PRJ })).thread.threadId as string;
  assert.equal(threadBy(hn.db, moved)!.reach, "people");
  assert.equal(threadBy(hn.db, started)!.reach, "project");
  // M-1: an open chat moved to another project is narrowed to the people in it, so the new project's members do not inherit what the old project's had
  await h["threads.move"]!(hn.ctx, { threadId: started, projectId: "prj_other" });
  assert.equal(threadBy(hn.db, started)!.reach, "people");
  await h["threads.move"]!(hn.ctx, { threadId: moved, projectId: "prj_other" });
  assert.equal(threadBy(hn.db, moved)!.reach, "people", "one already narrowed keeps that");
  await h["threads.move"]!(hn.ctx, { threadId: moved, projectId: null });
  assert.equal(hn.rows("SELECT reach FROM chat_thread WHERE id = ?", moved)[0]!["reach"], null, "out of the project it has no reach to keep");
});

test("what carries on from a thread narrowed to some people is narrowed to the same people, and cannot be opened by whoever continues it", async () => {
  const hn = world();
  const src = (await start(hn.ctx, { projectId: PRJ, reach: "people", people: [MAYA] })).thread.threadId as string;
  const msg = (await h["chat.post"]!(hn.ctx, { threadId: src, body: "Between us", idempotencyKey: "r1" })).message.messageId as string;
  const next = (await h["threads.continue_from"]!(hn.ctx, { threadId: src, messageId: msg, title: "Next" })).thread;
  assert.equal(next.reach, "people");
  assert.deepEqual(next.members.map((m: Loose) => m.id).sort(), [DANA, MAYA].sort(), "the people who could read the source are seated");
  assert.equal(await failure(() => h["threads.continue_from"]!(hn.ctx, { threadId: src, messageId: msg, reach: "project" })), "validation.bad_input");
  const open = (await start(hn.ctx, { projectId: PRJ })).thread.threadId as string;
  const m2 = (await h["chat.post"]!(hn.ctx, { threadId: open, body: "Open", idempotencyKey: "r2" })).message.messageId as string;
  assert.equal((await h["threads.continue_from"]!(hn.ctx, { threadId: open, messageId: m2 })).thread.reach, "project");
  assert.equal((await h["threads.continue_from"]!(hn.ctx, { threadId: open, messageId: m2, reach: "people" })).thread.reach, "people");
});
