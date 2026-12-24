// Reply threads in 2.0 (slice T9): a thread of a project has none. chat.thread there carries on in a thread of the project, and the chat's own switch for where agents reply is never written. A chat on its own keeps what it had.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { threadBy } from "../projections.ts";
import { INTAKE, assertEventsConform, failure, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
let n = 0;
const k = () => `k${++n}`;
const world = () =>
  harness({
    calls: {
      "projects.get": (i) => ({ project: { projectId: i["projectId"], recordId: "rec_alpha" } }),
      "projects.members.list": () => ({ members: [] }),
    },
  });
async function chatWithMessage(hn: Harness, projectId?: string) {
  const id = (await h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: k(), ...(projectId ? { projectId } : {}) })).thread.threadId as string;
  const msg = (await h["chat.post"]!(hn.ctx, { threadId: id, body: "Idea", idempotencyKey: k() })).message.messageId as string;
  return { id, msg };
}

test("chat.thread under a message of a project makes a thread of the project, not a reply thread, and asking again finds it", async () => {
  const hn = world();
  const { id, msg } = await chatWithMessage(hn, "prj_alpha");
  hn.clear();
  const { thread } = await h["chat.thread"]!(hn.ctx, { threadId: id, messageId: msg });
  assert.equal(thread.kind, "chat");
  assert.equal(thread.listed, true);
  assert.equal(thread.projectId, "prj_alpha");
  assert.deepEqual([thread.parentThreadId, thread.parentMessageId], [id, msg]);
  assert.deepEqual(hn.names(), ["message.received", "thread.started", "thread.updated"]);
  assert.deepEqual(assertEventsConform(hn), []);
  hn.clear();
  assert.equal((await h["chat.thread"]!(hn.ctx, { threadId: id, messageId: msg })).thread.threadId, thread.threadId);
  assert.deepEqual(hn.names(), []);
});

test("under a chat on its own chat.thread still makes the inline thread it always did", async () => {
  const hn = world();
  const { id, msg } = await chatWithMessage(hn);
  const { thread } = await h["chat.thread"]!(hn.ctx, { threadId: id, messageId: msg });
  assert.equal(thread.kind, "thread");
  assert.equal(thread.listed, false);
});

test("a thread of a project never says its agents reply in threads, and the switch is never written", async () => {
  const hn = world();
  const { id } = await chatWithMessage(hn, "prj_alpha");
  assert.equal((await h["threads.get"]!(hn.ctx, { threadId: id })).thread.agentRepliesInThreads, false);
  hn.clear();
  const off = await h["threads.set_agent_replies"]!(hn.ctx, { threadId: id, inThreads: false });
  assert.equal(off.thread.agentRepliesInThreads, false);
  assert.deepEqual(hn.names(), []);
  assert.equal(await failure(() => h["threads.set_agent_replies"]!(hn.ctx, { threadId: id, inThreads: true })), "validation.bad_input");
  assert.equal(hn.rows("SELECT repliesIn FROM chat_thread WHERE id = ?", id)[0]!["repliesIn"], null);
  assert.equal(threadBy(hn.db, id)!.repliesIn, undefined);
});

test("a chat on its own keeps its own switch", async () => {
  const hn = world();
  const { id } = await chatWithMessage(hn);
  const on = await h["threads.set_agent_replies"]!(hn.ctx, { threadId: id, inThreads: true });
  assert.equal(on.thread.agentRepliesInThreads, true);
});
