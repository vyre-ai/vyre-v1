// Show to everyone: one press by the person whose Only-you post it is, and nobody else.
// @reads /generated/registry.json
import test from "node:test";
import assert from "node:assert/strict";
import { noteRead } from "../../../host/src/seams/answer-reads.ts";
import { failed, harness } from "../fixtures/harness.ts";

const BOSS = "usr_boss", ANNA = "usr_anna", OWN = "prj_own";
const world = () => harness({ projects: { [OWN]: [BOSS, ANNA] }, threads: { thr_1: { projectId: OWN, reach: "project", people: [BOSS] } } });
const ROOK = { id: "agt_rook", kind: "agent" as const, actingFor: BOSS, thread: "thr_1" };

test("the person shows an agent's post to everyone: the same words, no way back to the chat, and a second press changes nothing", async () => {
  const w = world();
  const { postId } = (await w.call("forum.post", { body: "The office is closed" }, ROOK)).post;
  assert.equal((await w.call("forum.get", { postId }, BOSS)).post.mayShow, true);
  assert.equal(await failed(w.call("forum.get", { postId }, ANNA)), "validation.not_found");
  await w.call("forum.show", { postId }, BOSS);
  const { post } = await w.call("forum.get", { postId }, ANNA);
  assert.deepEqual([post.place, post.body, post.by.id, post.forPerson, post.threadId], ["everyone", "The office is closed", "agt_rook", BOSS, undefined]);
  assert.equal((await w.call("forum.show", { postId }, BOSS)).post.place, "everyone");
});

test("what was private about it stays private: the chat it came from, and the person's vote and reaction", async () => {
  const w = world();
  const { postId } = (await w.call("forum.post", { body: "Which door?", choices: ["Red", "Blue"] }, ROOK)).post;
  await w.call("forum.choose", { postId, choice: 1 }, BOSS);
  await w.call("forum.react", { postId, reaction: "thanks" }, BOSS);
  const before = (await w.call("forum.get", { postId }, BOSS)).post;
  assert.deepEqual([before.reactions.length, before.choices.reduce((n: number, c: { count: number }) => n + c.count, 0)], [1, 1]);
  await w.call("forum.show", { postId }, BOSS);
  const { post } = await w.call("forum.get", { postId }, ANNA);
  assert.deepEqual([post.reactions.length, post.choices.map((c: { count: number }) => c.count)], [0, [0, 0]]);
  assert.equal((w.db.all("SELECT thread_id FROM forum_post WHERE id = ?", postId)[0] as { thread_id: string | null }).thread_id, null);
});

test("no agent and nobody else shows it", async () => {
  const w = world();
  const { postId } = (await w.call("forum.post", { body: "Only mine" }, ROOK)).post;
  assert.equal(await failed(w.call("forum.show", { postId }, ROOK)), "permission.no_grant");
  assert.equal(await failed(w.call("forum.show", { postId }, { id: BOSS, forAgent: "agt_rook" })), "permission.no_grant");
  assert.equal(await failed(w.call("forum.show", { postId }, ANNA)), "validation.not_found");
  assert.equal(await failed(w.call("forum.get", { postId }, ANNA)), "validation.not_found");
});

test("a post in a project, in a topic, or with replies keeps its readers", async () => {
  const w = world();
  const post = async (i: Record<string, unknown>): Promise<string> => (await w.call("forum.post", { body: "Hello", ...i }, BOSS)).post.postId;
  const answered = await post({ place: "me" });
  const reply = (await w.call("forum.reply", { postId: answered, body: "A note" }, BOSS)).post.postId;
  for (const postId of [await post({ place: "project", projectId: OWN }), await post({ place: "topic", topic: "Mine", topicFor: "me" }), answered, reply])
    assert.equal(await failed(w.call("forum.show", { postId }, BOSS)), "validation.precondition_failed");
  assert.equal(await failed(w.call("forum.get", { postId: answered }, ANNA)), "validation.not_found");
});

test("a reply written for one reader never becomes public with the post", async () => {
  const w = world();
  const { postId } = (await w.call("forum.post", { body: "The office is closed" }, ROOK)).post;
  const reply = (await w.call("forum.reply", { postId, body: "Do not tell Anna" }, BOSS)).post.postId;
  await assert.rejects(w.call("forum.show", { postId }, BOSS), (e: { error?: { message?: string } }) => /has replies/.test(e.error?.message ?? ""));
  for (const id of [postId, reply]) assert.equal(await failed(w.call("forum.get", { postId: id }, ANNA)), "validation.not_found");
});

test("a post written after the agent read something closed stays with its person, and so does one nothing is known about", async () => {
  const w = world();
  const closed = { ...ROOK, thread: "thr_1", id: "agt_reader" };
  noteRead({ thread: "thr_1", agent: closed.id, asker: BOSS, resource: { type: "file", id: "fil_pay" } });
  const told = (await w.call("forum.post", { body: "Pay goes up" }, closed)).post.postId;
  const old = (await w.call("forum.post", { body: "From before" }, ROOK)).post.postId;
  w.db.run("UPDATE forum_post SET from_open = NULL WHERE id = ?", old);
  for (const postId of [told, old]) {
    assert.equal((await w.call("forum.get", { postId }, BOSS)).post.mayShow, undefined);
    await assert.rejects(w.call("forum.show", { postId }, BOSS), (e: { error?: { message?: string } }) => /write a post of your own/.test(e.error?.message ?? ""));
    assert.equal(await failed(w.call("forum.get", { postId }, ANNA)), "validation.not_found");
  }
});

test("the button is there only while the press would go through: gone with a reply, and gone when what it was written from is closed to somebody", async () => {
  const w = harness({ projects: { [OWN]: [BOSS, ANNA] }, members: [BOSS, ANNA], threads: { thr_1: { projectId: OWN, reach: "project", people: [BOSS] } } });
  const reader = { ...ROOK, id: "agt_button" };
  noteRead({ thread: "thr_1", agent: reader.id, asker: BOSS, resource: { type: "project", id: OWN } });
  const ask = async (postId: string): Promise<unknown[]> => [
    (await w.call("forum.get", { postId }, BOSS)).post.mayShow,
    (await w.call("forum.feed", {}, BOSS)).posts.find((p: { postId: string }) => p.postId === postId).mayShow,
  ];
  const answered = (await w.call("forum.post", { body: "Open on Monday" }, ROOK)).post.postId;
  const read = (await w.call("forum.post", { body: "From the project" }, reader)).post.postId;
  assert.deepEqual([await ask(answered), await ask(read)], [[true, true], [true, true]]);
  await w.call("forum.reply", { postId: answered, body: "Noted" }, BOSS);
  w.leave(OWN, ANNA);
  assert.deepEqual([await ask(answered), await ask(read)], [[undefined, undefined], [undefined, undefined]]);
  for (const postId of [answered, read]) assert.equal(await failed(w.call("forum.show", { postId }, BOSS)), "validation.precondition_failed");
});
