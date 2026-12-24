// A thread that was folded answers as its parent: an old phone that replays a read of the old thread id gets the parent's messages and `foldedInto`, not an empty thread. Reach is judged on the parent.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { addMember } from "../projections.ts";
import { unreadOf } from "../handlers/g24a.ts";
import { DANA, INTAKE, LEO, MAYA, contractErrors, failure, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
let n = 0;
const k = () => `k${++n}`;
const host = (hn: Harness) => hn.as({ kind: "service", id: "svc_host" });

/** Things the door refuses the caller a view of, by id: a guest shared into the old thread alone is allowed it and refused the parent. */
const noView = new Set<string>();
function world() {
  noView.clear();
  return harness({
    calls: {
      "access.check": (i) => ({ decision: { effect: noView.has((i["resource"] as { id: string }).id) ? "deny" : "allow" } }),
      "projects.get": (i) => ({ project: { projectId: i["projectId"], recordId: "rec_alpha" } }),
      "projects.members.list": () => ({ members: [] }),
      "engine.turns.list": () => ({ turns: [] }),
    },
  });
}

/** A parent with a message, two replies under it, and the chain folded into the parent. */
async function folded(hn: Harness) {
  const parent = (await h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: k() })).thread.threadId as string;
  addMember(hn.ctx, parent, MAYA);
  const root = (await h["chat.post"]!(hn.ctx, { threadId: parent, body: "Pricing?", idempotencyKey: k() })).message.messageId as string;
  const reply = (await h["chat.thread"]!(hn.ctx, { threadId: parent, messageId: root })).thread.threadId as string;
  await h["chat.post"]!(hn.ctx, { threadId: reply, body: "Per seat", idempotencyKey: k() });
  await h["chat.post"]!(hn.person(MAYA), { threadId: reply, body: "Agreed", idempotencyKey: k() });
  const out = await h["threads.fold"]!(host(hn), { threadId: reply });
  assert.equal(out.action, "fold");
  return { parent, reply, root };
}
const bodies = (r: Loose) => (r.messages as Array<{ body: string }>).map((m) => m.body);

test("an old read of the folded thread's messages answers with the parent's, folded ones included, and says where it went", async () => {
  const hn = world();
  const { parent, reply } = await folded(hn);
  const old = await h["chat.messages.list"]!(hn.ctx, { threadId: reply });
  assert.deepEqual(bodies(old), ["Pricing?", "Per seat", "Agreed"]);
  assert.equal(old.foldedInto, parent);
  assert.deepEqual(old, { ...(await h["chat.messages.list"]!(hn.ctx, { threadId: parent })), foldedInto: parent }, "the same answer as asking for the parent");
  assert.deepEqual(contractErrors("chat.messages.list", "out", old), []);
});

test("an old read of the thread itself is the parent's row, an old read mark leaves the caller's own place in the parent alone, an old catch-up counts the parent", async () => {
  const hn = world();
  const { parent, reply } = await folded(hn);
  const got = await h["threads.get"]!(hn.ctx, { threadId: reply });
  assert.deepEqual([got.thread.threadId, got.foldedInto], [parent, parent]);
  assert.deepEqual(contractErrors("threads.get", "out", got), []);
  const mark = (id: string) => hn.rows("SELECT seq FROM chat_thread_read WHERE thread = ? AND principal = ?", id, MAYA);
  const before = mark(parent);
  const read = await h["threads.mark_read"]!(hn.person(MAYA), { threadId: reply, upto: 99 });
  assert.equal(read.foldedInto, parent);
  assert.equal(read.unread, unreadOf(hn.ctx, parent, MAYA), "it says how much of the parent is unread for her");
  assert.deepEqual(mark(parent), before, "the old id's upto counts the old sequence, so Maya's own place in the parent does not move");
  assert.equal(mark(reply).length, 0, "and nothing is written on the tombstone");
  await h["threads.mark_read"]!(hn.person(MAYA), { threadId: reply, unread: true });
  assert.deepEqual(mark(parent), before, "nor does a mark-unread through the old id");
  const catchUp = await h["chat.catch_up"]!(hn.ctx, { threadId: reply });
  assert.equal(catchUp.foldedInto, parent);
  assert.deepEqual(contractErrors("chat.catch_up", "out", catchUp), []);
});

test("a thread that was not folded answers as it always did, with no foldedInto", async () => {
  const hn = world();
  const { parent } = await folded(hn);
  const plain = await h["chat.messages.list"]!(hn.ctx, { threadId: parent });
  assert.equal("foldedInto" in plain, false);
  assert.equal("foldedInto" in (await h["threads.get"]!(hn.ctx, { threadId: parent })), false);
});

test("reach is judged on the parent: someone who may not read it gets the plain not-found, whatever they ask by", async () => {
  const hn = world();
  const { parent, reply } = await folded(hn);
  for (const cap of ["chat.messages.list", "threads.get", "threads.mark_read", "chat.catch_up"])
    assert.equal(await failure(() => h[cap]!(hn.person(LEO), { threadId: reply })), "validation.not_found", cap);
  assert.equal(await failure(() => h["chat.messages.list"]!(hn.person(LEO), { threadId: parent })), "validation.not_found");
  // and a parent narrowed to some people stays closed to the rest even through the old id
  const proj = (await h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], projectId: "prj_a", idempotencyKey: k() })).thread.threadId as string;
  addMember(hn.ctx, proj, MAYA);
  addMember(hn.ctx, proj, LEO);
  hn.db.run("UPDATE chat_thread SET reach = 'people' WHERE id = ?", proj);
  hn.db.run("DELETE FROM chat_thread_member WHERE thread = ? AND principal = ?", proj, LEO);
  hn.db.run("UPDATE chat_thread SET foldedInto = ?, closedAt = 1 WHERE id = ?", proj, reply);
  assert.equal(await failure(() => h["chat.messages.list"]!(hn.person(LEO), { threadId: reply })), "validation.not_found");
  assert.ok((await h["chat.messages.list"]!(hn.person(MAYA), { threadId: reply })).foldedInto === proj);
  void DANA;
});

test("a chain of folds is followed to the last parent, and a loop or a missing parent is not found rather than endless", async () => {
  const hn = world();
  const { parent, reply } = await folded(hn);
  const mid = (await h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: k() })).thread.threadId as string;
  hn.db.run("UPDATE chat_thread SET foldedInto = ? WHERE id = ?", mid, parent);
  hn.db.run("UPDATE chat_thread SET foldedInto = ? WHERE id = ?", parent, mid);
  assert.equal(await failure(() => h["chat.messages.list"]!(hn.ctx, { threadId: reply })), "validation.not_found");
  hn.db.run("UPDATE chat_thread SET foldedInto = 'thr_gone' WHERE id = ?", reply);
  assert.equal(await failure(() => h["chat.messages.list"]!(hn.ctx, { threadId: reply })), "validation.not_found");
});

test("a grant on the old id alone never reads the parent: a guest shared into just the old thread is not found, by every read", async () => {
  const hn = world();
  const { parent, reply } = await folded(hn);
  noView.add(parent); // the door lets this caller the old thread and refuses the parent
  for (const cap of ["chat.messages.list", "threads.get", "threads.mark_read", "chat.catch_up"])
    assert.equal(await failure(() => h[cap]!(hn.ctx, { threadId: reply })), "validation.not_found", cap);
  noView.clear();
  assert.equal((await h["chat.messages.list"]!(hn.ctx, { threadId: reply })).foldedInto, parent, "and with the parent allowed it answers");
});

test("the old thread's offsets are ignored: after, before and upto belong to a sequence that no longer exists", async () => {
  const hn = world();
  const { parent, reply } = await folded(hn);
  const all = bodies(await h["chat.messages.list"]!(hn.ctx, { threadId: parent }));
  assert.deepEqual(bodies(await h["chat.messages.list"]!(hn.ctx, { threadId: reply, after: 999 })), all, "after the end of the old thread would be nothing; it is the parent's newest page");
  assert.deepEqual(bodies(await h["chat.messages.list"]!(hn.ctx, { threadId: reply, before: 1 })), all, "before the start would be nothing too");
  const mark = () => hn.rows("SELECT seq FROM chat_thread_read WHERE thread = ? AND principal = ?", parent, DANA);
  await h["threads.mark_read"]!(hn.ctx, { threadId: parent, upto: 1 });
  const was = mark();
  await h["threads.mark_read"]!(hn.ctx, { threadId: reply, upto: 500 });
  assert.deepEqual(mark(), was, "an old phone saying it read to 500 does not mark the parent read");
  assert.equal((await h["threads.mark_read"]!(hn.ctx, { threadId: reply, upto: 500 })).unread, unreadOf(hn.ctx, parent, DANA), "it hears how much is still unread");
  await h["threads.mark_read"]!(hn.ctx, { threadId: parent });
  assert.equal((await h["threads.mark_read"]!(hn.ctx, { threadId: reply, unread: true })).unread, 0, "and a mark-unread through the old id does not unread it");
});
