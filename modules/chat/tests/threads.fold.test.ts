// Reply chains in 2.0 (slice T6): a short quiet chain folds into its parent keeping every id; a long or open one becomes a thread of its own; both leave a trail, and nothing is deleted.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { addMember, insertThread, lastMessages, messageBy, threadBy } from "../projections.ts";
import { ensureMentionTable } from "../handlers/pace.ts";
import { DANA, INTAKE, LEO, MAYA, assertEventsConform, failure, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
let n = 0;
const k = () => `k${++n}`;
type Turns = Array<{ state: string }>;

function world(turns: Turns | "fail" = []) {
  return harness({
    calls: {
      "projects.get": (i) => ({ project: { projectId: i["projectId"], recordId: "rec_alpha" } }),
      "projects.members.list": () => ({ members: [] }),
      "engine.turns.list": () => {
        if (turns === "fail") throw new Error("not available");
        return { turns };
      },
    },
  });
}
const host = (hn: Harness) => hn.as({ kind: "service", id: "svc_host" });
const post = async (ctx: Harness["ctx"], threadId: string, body: string, extra: Record<string, unknown> = {}) =>
  (await h["chat.post"]!(ctx, { threadId, body, idempotencyKey: k(), ...extra })).message as { messageId: string };

/** A parent chat with Dana, Maya and an agent, one message in it, and a reply chain of `replies` messages under that message. */
async function chain(hn: Harness, replies: number, projectId?: string) {
  const { thread: parent } = await h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], title: "Parent", idempotencyKey: k(), ...(projectId ? { projectId } : {}) });
  addMember(hn.ctx, parent.threadId, MAYA);
  const root = await post(hn.ctx, parent.threadId, "What do we charge?");
  // chat.thread under a project makes a thread of the project now, so a reply chain of a project (made before 2.0) is written as 1.0 wrote it
  const reply = projectId
    ? { threadId: insertThread(hn.ctx, { kind: "thread", starter: DANA, parentThreadId: parent.threadId, parentMessageId: root.messageId, listed: false }).id }
    : (await h["chat.thread"]!(hn.ctx, { threadId: parent.threadId, messageId: root.messageId })).thread;
  if (projectId) addMember(hn.ctx, reply.threadId, DANA, "owner");
  const ids: string[] = [];
  for (let i = 0; i < replies; i++) {
    hn.advance(1000);
    ids.push((await post(i % 2 === 0 ? hn.ctx : hn.person(MAYA), reply.threadId, `reply ${i + 1}`)).messageId);
  }
  await post(hn.ctx, parent.threadId, "Later in the parent");
  hn.clear();
  return { parentId: parent.threadId as string, replyId: reply.threadId as string, rootId: root.messageId, ids };
}

test("a short quiet chain folds: ids kept, quoted, appended in time order, the old thread points to the parent", async () => {
  const hn = world();
  const c = await chain(hn, 2);
  const lastBefore = Math.max(...hn.rows('SELECT threadSeq FROM chat_message WHERE thread = ?', c.parentId).map((r) => Number(r["threadSeq"])));
  const out = await h["threads.fold"]!(host(hn), { threadId: c.replyId });
  assert.deepEqual([out.action, out.messages], ["fold", 2]);
  for (const [i, id] of c.ids.entries()) {
    const m = messageBy(hn.db, id)!;
    assert.equal(m.thread, c.parentId, "it is in the parent now");
    assert.equal(hn.rows("SELECT threadSeq, movedFrom FROM chat_message WHERE id = ?", id)[0]!["threadSeq"], lastBefore + 1 + i, "after everything that was there");
    assert.equal(hn.rows("SELECT movedFrom FROM chat_message WHERE id = ?", id)[0]!["movedFrom"], c.replyId);
    assert.equal(m.replyTo, c.rootId, "each reply quotes what it answered");
  }
  assert.equal(hn.rows("SELECT id FROM chat_message WHERE thread = ?", c.replyId).length, 0);
  const tomb = threadBy(hn.db, c.replyId)!;
  assert.equal(tomb.foldedInto, c.parentId);
  assert.notEqual(tomb.closedAt, undefined);
  assert.deepEqual(hn.names(), ["thread.updated", "thread.closed"]);
  assert.equal(hn.emitted.at(-1)!.payload["foldedInto"], c.parentId, "whoever hears it closed knows its messages are in the parent");
  assert.deepEqual(assertEventsConform(hn), []);
  assert.equal(hn.rows("SELECT id FROM chat_message WHERE movedFrom = ?", c.replyId).length, 2, "reversible: the messages say where they came from");
});

test("folding twice is the same fold", async () => {
  const hn = world();
  const c = await chain(hn, 1);
  await h["threads.fold"]!(host(hn), { threadId: c.replyId });
  hn.clear();
  assert.equal((await h["threads.fold"]!(host(hn), { threadId: c.replyId })).action, "settled");
  assert.deepEqual(hn.names(), []);
});

test("what points at a moved message keeps pointing at it: mentions and blocks", async () => {
  const hn = world();
  const c = await chain(hn, 1);
  const { blockId, messageId } = hn.seedQuestion(c.replyId, { mode: "free" });
  hn.db.run("UPDATE chat_block SET state = 'answered' WHERE id = ?", blockId);
  ensureMentionTable(hn.ctx);
  hn.db.run("INSERT INTO chat_mention (message, thread, person, at) VALUES (?, ?, ?, 1)", c.ids[0]!, c.replyId, MAYA);
  void messageId;
  await h["threads.fold"]!(host(hn), { threadId: c.replyId });
  assert.equal(hn.rows("SELECT thread FROM chat_mention WHERE message = ?", c.ids[0]!)[0]!["thread"], c.parentId);
  assert.equal(hn.rows("SELECT thread FROM chat_block WHERE id = ?", blockId)[0]!["thread"], c.parentId);
  assert.ok(messageBy(hn.db, messageId), "the message with the block is still there under its own id");
});

test("a chain of four never folds: it is promoted, and fold refuses it", async () => {
  const hn = world();
  const c = await chain(hn, 4);
  assert.equal(await failure(() => h["threads.fold"]!(host(hn), { threadId: c.replyId })), "validation.precondition_failed");
  assert.equal(messageBy(hn.db, c.ids[0]!)!.thread, c.replyId, "nothing moved");
  const out = await h["threads.settle_replies"]!(host(hn), {});
  assert.deepEqual([out.chains, out.folded, out.promoted, out.reasons], [1, 0, 1, { long: 1 }]);
});

test("a question that waits keeps a chain from folding, however short", async () => {
  const hn = world();
  const c = await chain(hn, 1);
  hn.seedQuestion(c.replyId, { mode: "free" });
  const out = await h["threads.promote"]!(host(hn), { threadId: c.replyId });
  assert.deepEqual([out.action, out.reasons], ["promote", ["open_block"]]);
  assert.equal((await h["threads.fold"]!(host(hn), { threadId: c.replyId })).action, "settled", "a chain already listed on its own is not folded afterwards");
  assert.equal(messageBy(hn.db, c.ids[0]!)!.thread, c.replyId);
});

test("a turn running or parked in the chain keeps it from folding; an engine that cannot answer makes it wait", async () => {
  const running = world([{ state: "running" }]);
  const a = await chain(running, 1);
  assert.deepEqual((await h["threads.settle_replies"]!(host(running), { dryRun: true })).reasons, { open_turn: 1 });
  assert.equal(messageBy(running.db, a.ids[0]!)!.thread, a.replyId);
  const parked = world([{ state: "waiting" }]);
  await chain(parked, 1);
  assert.deepEqual((await h["threads.settle_replies"]!(host(parked), { dryRun: true })).reasons, { open_wait: 1 });
  const dark = world("fail");
  const b = await chain(dark, 1);
  const out = await h["threads.settle_replies"]!(host(dark), {});
  assert.deepEqual([out.folded, out.promoted, out.later], [0, 0, 1]);
  assert.equal(messageBy(dark.db, b.ids[0]!)!.thread, b.replyId, "it waits, nothing changed");
});

test("someone in the chain who is not in the parent keeps it from folding", async () => {
  const hn = world();
  const c = await chain(hn, 1);
  addMember(hn.ctx, c.replyId, LEO);
  const out = await h["threads.settle_replies"]!(host(hn), { dryRun: true });
  assert.deepEqual(out.reasons, { other_people: 1 });
});

test("promote lists the chain as a thread of its own in the parent's project, keeps its reference, and leaves one line in the parent", async () => {
  const hn = world();
  const c = await chain(hn, 4, "prj_alpha");
  const before = lastMessages(hn.db, c.parentId).length;
  const out = await h["threads.promote"]!(host(hn), { threadId: c.replyId });
  assert.equal(out.action, "promote");
  const t = threadBy(hn.db, c.replyId)!;
  assert.deepEqual([t.listed, t.projectId, t.reach, t.parentThreadId, t.parentMessageId], [true, "prj_alpha", "people", c.parentId, c.rootId], "the parent is a private chat, so the chain is with its people (never wider than its root)");
  assert.equal(t.title, "Replies", "a private chat gives no words to read, so the title is the plain word");
  const msgs = lastMessages(hn.db, c.parentId);
  assert.equal(msgs.length, before + 1);
  assert.equal(msgs[msgs.length - 1]!.kind, "system");
  assert.equal(msgs[msgs.length - 1]!.body, "Replies continue in Replies.");
  assert.equal(messageBy(hn.db, c.ids[0]!)!.thread, c.replyId, "the replies stay where they are");
  hn.clear();
  assert.equal((await h["threads.promote"]!(host(hn), { threadId: c.replyId })).action, "settled", "promoting twice leaves one line");
  assert.deepEqual(hn.names(), []);
});

test("a chain under a channel is named by its first reply, and one that is cut at the limit says so", async () => {
  const hn = world();
  const c = (await h["channels.create"]!(hn.ctx, { name: "intake", visibility: "public", memberIds: [MAYA], agentIds: [INTAKE], idempotencyKey: k() })).channel;
  const root = await post(hn.ctx, c.mainThreadId, "Pricing?");
  const reply = (await h["chat.thread"]!(hn.ctx, { threadId: c.mainThreadId, messageId: root.messageId })).thread.threadId as string;
  for (const body of [`${"w".repeat(120)}`, "two", "three", "four"]) await post(hn.ctx, reply, body);
  await h["threads.promote"]!(host(hn), { threadId: reply });
  const title = threadBy(hn.db, reply)!.title!;
  assert.equal(title.length, 80);
  assert.ok(title.endsWith("…"));
  assert.equal(threadBy(hn.db, reply)!.projectId, undefined, "a channel with no project leaves it on its own");
  assert.equal(threadBy(hn.db, reply)!.listed, true);
});

test("a dry run counts and writes nothing; settle_replies walks a batch at a time", async () => {
  const hn = world();
  await chain(hn, 1);
  await chain(hn, 5);
  await chain(hn, 2);
  const dry = await h["threads.settle_replies"]!(host(hn), { dryRun: true });
  assert.deepEqual([dry.chains, dry.folded, dry.promoted, dry.messagesMoved, dry.dryRun], [3, 2, 1, 3, true]);
  assert.equal(hn.rows("SELECT id FROM chat_thread WHERE foldedInto IS NOT NULL").length, 0);
  const first = await h["threads.settle_replies"]!(host(hn), { limit: 2 });
  assert.equal(first.chains, 2);
  assert.ok(first.next);
  const rest = await h["threads.settle_replies"]!(host(hn), { limit: 2, cursor: first.next });
  assert.equal(rest.chains, 1);
  assert.equal(hn.rows("SELECT id FROM chat_thread WHERE foldedInto IS NOT NULL").length, 2);
  const again = await h["threads.settle_replies"]!(host(hn), {});
  assert.equal(again.chains, 0, "settled chains are not walked again");
});

test("a person who read the chain and the parent to their ends is moved on; anyone else sees the moved messages as new once", async () => {
  const hn = world();
  const c = await chain(hn, 2);
  const seq = (id: string) => Number(hn.rows("SELECT MAX(threadSeq) AS s FROM chat_message WHERE thread = ?", id)[0]!["s"]);
  await h["threads.mark_read"]!(hn.ctx, { threadId: c.replyId, upto: seq(c.replyId) });
  await h["threads.mark_read"]!(hn.ctx, { threadId: c.parentId, upto: seq(c.parentId) });
  await h["threads.mark_read"]!(hn.person(MAYA), { threadId: c.replyId, upto: seq(c.replyId) });
  await h["threads.mark_read"]!(hn.person(MAYA), { threadId: c.parentId, upto: 1 });
  const read = (who: string) => Number(hn.rows("SELECT seq FROM chat_thread_read WHERE thread = ? AND principal = ?", c.parentId, who)[0]?.["seq"] ?? 0);
  const mayaBefore = read(MAYA);
  await h["threads.fold"]!(host(hn), { threadId: c.replyId });
  assert.equal(read(DANA), seq(c.parentId), "Dana had read it all, so she has now");
  assert.equal(mayaBefore, 1);
  assert.equal(read(MAYA), 1, "Maya had read the chain but not the parent to its end, so the moved messages are new to her");
});

test("only the Space itself folds, promotes or settles: a person and an agent are refused and nothing moves", async () => {
  const hn = world();
  const c = await chain(hn, 1);
  for (const [cap, input] of [["threads.fold", { threadId: c.replyId }], ["threads.promote", { threadId: c.replyId }], ["threads.settle_replies", {}]] as const) {
    assert.equal(await failure(() => h[cap]!(hn.ctx, input)), "permission.no_grant", cap);
    assert.equal(await failure(() => h[cap]!(hn.agent(INTAKE, DANA), input)), "permission.no_grant", cap);
  }
  assert.equal(messageBy(hn.db, c.ids[0]!)!.thread, c.replyId);
});

test("a chain promoted under a parent narrowed to some people is narrowed to the same people, never wider than its parent", async () => {
  const hn = world();
  const c = await chain(hn, 4, "prj_alpha");
  addMember(hn.ctx, c.replyId, LEO);
  hn.db.run("UPDATE chat_thread SET reach = 'people' WHERE id = ?", c.parentId);
  const out = await h["threads.promote"]!(host(hn), { threadId: c.replyId });
  assert.equal(out.action, "promote");
  const t = threadBy(hn.db, c.replyId)!;
  assert.equal(t.reach, "people");
  const members = hn.rows("SELECT principal FROM chat_thread_member WHERE thread = ? AND deleted_at IS NULL", c.replyId).map((r) => String(r["principal"]));
  assert.ok(!members.includes(LEO), "someone who was never in the parent is not in the chain");
  assert.ok(members.includes(DANA) && members.includes(MAYA));
});

test("a promoted chain under a narrowed parent has the parent's people, including those who never replied, and no one else", async () => {
  const hn = world();
  const c = await chain(hn, 4, "prj_alpha");
  addMember(hn.ctx, c.parentId, LEO);
  hn.db.run("UPDATE chat_thread SET reach = 'people' WHERE id = ?", c.parentId);
  await h["threads.promote"]!(host(hn), { threadId: c.replyId });
  const members = hn.rows("SELECT principal FROM chat_thread_member WHERE thread = ? AND deleted_at IS NULL", c.replyId).map((r) => String(r["principal"]));
  const parent = hn.rows("SELECT principal FROM chat_thread_member WHERE thread = ? AND deleted_at IS NULL", c.parentId).map((r) => String(r["principal"]));
  assert.deepEqual(members.filter((m) => m.startsWith("usr_")).sort(), parent.filter((m) => m.startsWith("usr_")).sort());
  assert.ok(members.includes(LEO), "LEO never replied but can read the parent");
});

test("a promoted chain under a parent that was a private chat in 1.0 is with its people though nothing narrowed it since", async () => {
  const hn = world();
  const c = await chain(hn, 4, "prj_alpha");
  await h["threads.promote"]!(host(hn), { threadId: c.replyId });
  assert.equal(threadBy(hn.db, c.replyId)!.reach, "people", "the root is a private chat");
});
