// A person has one main chat with each agent, and every door opens the same one (2.0, DESIGN-AGENTS-2.0 parts 3 and 13).
import test from "node:test";
import assert from "node:assert/strict";
import { consumers, handlers } from "../impl.ts";
import { addAgent, addMember, ensure, insertMessage, insertThread, threadBy } from "../projections.ts";
import { DANA, DRAFTER, INTAKE, MAYA, assertEventsConform, contractErrors, failure, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";
import { ensurePrivate } from "../handlers/private.ts";
import { threadErase } from "../handlers/purge.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
let n = 0;
const k = () => `m${++n}`;

const world = () =>
  harness({
    calls: {
      "agents.get": (i) => ({ agent: { id: i["agentId"], name: i["agentId"] === INTAKE ? "Intake" : "Drafter" } }),
      "access.principals.get": () => ({ principal: { name: "Someone" } }),
      "files.resolve": () => ({ file: null }),
    },
  });
const main = async (hn: Harness, who = DANA, agentId = INTAKE): Promise<Loose> =>
  (await h["threads.main"]!(hn.person(who), { agentId, idempotencyKey: k() })).thread;
const started = async (hn: Harness, who = DANA, agentIds = [INTAKE]): Promise<string> =>
  (await h["chat.start"]!(hn.person(who), { kind: "chat", agentIds, idempotencyKey: k() })).thread.threadId as string;
/** Any chat at all, so the tables are there to count. */
const insertThreadElsewhere = (hn: Harness) => {
  ensure(hn.db);
  insertThread(hn.ctx, { kind: "chat", starter: MAYA, listed: true });
};
const say = (hn: Harness, id: string, body = "hello") => insertMessage(hn.ctx, id, { author: DANA, kind: "text", body });

test("the first time a chat is made, named after the agent, with only the two in it; after that it is the same one", async () => {
  const hn = world();
  const first = await main(hn);
  assert.equal(first.title, "Intake");
  assert.deepEqual(first.members.map((m: Loose) => m.id), [DANA]);
  assert.deepEqual(first.agents.map((a: Loose) => [a.agentId, a.mode]), [[INTAKE, "lead"]]);
  assert.equal((await main(hn)).threadId, first.threadId);
  assert.deepEqual(contractErrors("threads.main", "out", { thread: first }), []);
  assert.deepEqual(assertEventsConform(hn), []);
});

test("each person and each agent has their own", async () => {
  const hn = world();
  const ids = [await main(hn), await main(hn, MAYA), await main(hn, DANA, DRAFTER)].map((t) => t.threadId);
  assert.equal(new Set(ids).size, 3);
});

test("a chat they already have becomes the main one: the one with the latest message, and nothing in any of them changes", async () => {
  const hn = world();
  const [a, b, c] = [await started(hn), await started(hn), await started(hn)];
  const [ma, mb] = [say(hn, a, "older"), say(hn, b, "newer")];
  hn.db.run("UPDATE chat_message SET createdAt = ? WHERE id = ?", 1000, ma.id);
  hn.db.run("UPDATE chat_message SET createdAt = ? WHERE id = ?", 2000, mb.id);
  const count = () => hn.rows("SELECT id FROM chat_message").length;
  const before = count();
  assert.equal((await main(hn)).threadId, b);
  say(hn, a, "newest of all");
  assert.equal((await main(hn)).threadId, b, "it is remembered, so talk in a thread beside it does not move it");
  assert.equal(count(), before + 1);
  for (const id of [a, b, c]) assert.ok(threadBy(hn.db, id), "all of them are still there");
});

test("a chat about a folder is never taken as the main one", async () => {
  const hn = world();
  const folder = await started(hn);
  say(hn, folder);
  hn.db.run("UPDATE chat_thread SET folderId = ? WHERE id = ?", "fld_1", folder);
  assert.notEqual((await main(hn)).threadId, folder);
});

test("a chat with somebody else in it, about something, or of a project is never taken", async () => {
  const hn = world();
  const other = await started(hn);
  addMember(hn.ctx, other, MAYA);
  const two = await started(hn, DANA, [INTAKE, DRAFTER]);
  const make = (extra: object) => {
    const t = insertThread(hn.ctx, { kind: "chat", starter: DANA, listed: true, ...extra });
    addMember(hn.ctx, t.id, DANA, "owner");
    addAgent(hn.ctx, t.id, { agentId: INTAKE, mode: "lead", addedBy: DANA });
    return t.id;
  };
  const not = [
    other,
    two,
    make({ recordId: "rec_a" }),
    make({ scopeType: "record", scopeId: "rec_a" }),
    make({ projectId: "prj_a", reach: "people" }),
    make({ parentThreadId: other }),
    make({ listed: false }),
    make({ kind: "ask" }),
  ];
  for (const id of not) say(hn, id);
  assert.ok(!not.includes((await main(hn)).threadId));
});

test("a sealed chat is not the main one, even when it was: a plain line would be refused or left unsealed there", async () => {
  const hn = world();
  const t = await started(hn);
  assert.equal((await main(hn)).threadId, t);
  ensurePrivate(hn.db);
  hn.db.run('INSERT INTO chat_private ("thread", "owner", "keyId", "sealedAt") VALUES (?, ?, ?, ?)', t, DANA, "key", 1);
  assert.notEqual((await main(hn)).threadId, t);
});

test("archived or closed it stays the main one; deleted, or with somebody new in it, the next is found or made", async () => {
  const hn = world();
  const first = (await main(hn)).threadId as string;
  await h["threads.archive"]!(hn.person(DANA), { threadId: first });
  assert.equal((await main(hn)).threadId, first, "archived");
  hn.db.run("UPDATE chat_thread SET closedAt = 5 WHERE id = ?", first);
  assert.equal((await main(hn)).threadId, first, "closed");
  addMember(hn.ctx, first, MAYA);
  const second = (await main(hn)).threadId as string;
  assert.notEqual(second, first, "no longer only theirs");
  hn.db.run("UPDATE chat_thread SET deleted_at = 5 WHERE id = ?", second);
  assert.ok(![first, second].includes((await main(hn)).threadId), "deleted");
});

test("closed, it opens again when they write in it; any other chat of theirs still asks to be reopened first", async () => {
  const hn = world();
  const id = (await main(hn)).threadId as string;
  const other = await started(hn);
  for (const threadId of [id, other]) await h["threads.close"]!(hn.person(DANA), { threadId });
  const post = (threadId: string) => h["chat.post"]!(hn.person(DANA), { threadId, body: "one more thing", idempotencyKey: k() });
  await post(id);
  assert.equal(threadBy(hn.db, id)?.closedAt, undefined, "open again");
  assert.equal(await failure(() => post(other)), "validation.bad_input");
  // with somebody else in it, it is no longer their main chat
  await h["threads.close"]!(hn.person(DANA), { threadId: id });
  addMember(hn.ctx, id, MAYA);
  assert.equal(await failure(() => post(id)), "validation.bad_input");
});

test("a chat they put away is not brought back as the main one", async () => {
  const hn = world();
  const old = await started(hn);
  await h["threads.archive"]!(hn.person(DANA), { threadId: old });
  assert.notEqual((await main(hn)).threadId, old);
});

test("an agent they may not see has no main chat, and nothing is made", async () => {
  const hn = harness({
    calls: {
      "agents.get": () => {
        throw { code: "validation.not_found", message: "no such agent", details: { reason: "private" } };
      },
    },
  });
  insertThreadElsewhere(hn);
  const before = hn.rows("SELECT id FROM chat_thread").length;
  assert.equal(await failure(() => main(hn)), "validation.not_found");
  assert.equal(hn.rows("SELECT id FROM chat_thread").length, before);
});

test("a chat erased for good leaves nothing that remembers it", async () => {
  const hn = world();
  const t = (await main(hn)).threadId as string;
  await threadErase(hn.as({ kind: "service", id: "svc_host" }), { threadId: t, idempotencyKey: k() } as never);
  assert.equal(hn.rows("SELECT thread FROM chat_agent_main WHERE thread = ?", t).length, 0);
});

const renamed = (hn: Harness, was: string, name: string) =>
  consumers["chat.agent_renamed"].run(hn.as({ kind: "service", id: "svc_host" }), { payload: { agentId: INTAKE, name, was } });
const titleOf = (hn: Harness, id: string) => threadBy(hn.db, id)!.title;

test("renaming an agent renames each person main chat with it that still carries the old name", async () => {
  const hn = world();
  const mine = (await main(hn)).threadId as string;
  const theirs = (await main(hn, MAYA)).threadId as string;
  assert.deepEqual((await renamed(hn, "Intake", "Front Desk")).sort(), [mine, theirs].sort());
  assert.deepEqual([titleOf(hn, mine), titleOf(hn, theirs)], ["Front Desk", "Front Desk"]);
  assert.deepEqual(assertEventsConform(hn), []);
});

test("a rename names that agent's main chats, and leaves another agent's and one that others are in now", async () => {
  const hn = world();
  const topic = (await main(hn)).threadId as string;
  const shared = (await main(hn, MAYA)).threadId as string;
  const other = (await main(hn, DANA, DRAFTER)).threadId as string;
  hn.db.run("UPDATE chat_thread SET title = ? WHERE id = ?", "Office internet", topic);
  addMember(hn.ctx, shared, DANA);
  assert.deepEqual(await renamed(hn, "Intake", "Front Desk"), [topic]);
  assert.deepEqual([titleOf(hn, topic), titleOf(hn, shared), titleOf(hn, other)], ["Front Desk", "Intake", "Drafter"]);
});
