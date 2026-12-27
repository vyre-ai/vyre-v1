// Take back: the person removes what their agent posted to others, and can put it back.
// @reads /generated/registry.json
import test from "node:test";
import assert from "node:assert/strict";
import { failed, harness } from "../fixtures/harness.ts";

const BOSS = "usr_boss", ANNA = "usr_anna", OWN = "prj_own";
const world = () => harness({ projects: { [OWN]: [BOSS, ANNA] }, threads: { thr_1: { projectId: OWN, reach: "project", people: [BOSS] } } });
type World = ReturnType<typeof world>;
const agent = (w: World) => w.agent(BOSS, "thr_1");
const byAgent = async (w: World, body: string, input: Record<string, unknown> = { place: "project", projectId: OWN }): Promise<string> =>
  (await w.call("forum.post", { body, ...input }, agent(w))).post.postId;
const bodies = async (w: World, who: string, input: Record<string, unknown> = {}): Promise<string[]> =>
  (await w.call("forum.feed", input, who)).posts.map((p: { body: string }) => p.body);

test("a post taken back is gone for everyone, everywhere it was read, and put back it is there again", async () => {
  const w = world();
  const postId = await byAgent(w, "Quarterly numbers slipped badly");
  await w.call("forum.react", { postId, reaction: "thanks" }, ANNA);
  assert.deepEqual(await w.call("forum.take_back", { postId }, BOSS), { takenBack: true });
  assert.equal(w.events[0]?.name, "forum.reacted");
  for (const who of [BOSS, ANNA]) {
    assert.deepEqual(await bodies(w, who), []);
    assert.deepEqual(await bodies(w, who, { q: "numbers" }), []);
    assert.deepEqual(await bodies(w, who, { match: "the quarterly numbers" }), []);
    assert.equal(await failed(w.call("forum.get", { postId }, who)), "validation.not_found");
    assert.equal(await failed(w.call("forum.reply", { postId, body: "What?" }, who)), "validation.not_found");
    const did = await w.call("forum.did", { agentId: "agt_rook" }, who);
    assert.deepEqual([did.posts, did.thanks, did.did.length], [0, 0, 0]);
    assert.deepEqual((await w.call("forum.topics", {}, who)).topics, []);
  }
  assert.equal(w.told(postId), null);
  assert.deepEqual(await w.call("forum.take_back", { postId, on: false }, BOSS), { takenBack: false });
  assert.deepEqual(await bodies(w, ANNA), ["Quarterly numbers slipped badly"]);
});

test("a reply taken back takes what was answered under it, and leaves the post", async () => {
  const w = world();
  const postId = (await w.call("forum.post", { body: "Lunch on Friday", place: "project", projectId: OWN }, ANNA)).post.postId;
  const reply = (await w.call("forum.reply", { postId, body: "Secret ingredient pelican" }, agent(w))).post.postId;
  const under = (await w.call("forum.reply", { postId: reply, body: "Which flamingo" }, ANNA)).post.postId;
  await w.call("forum.take_back", { postId: reply }, BOSS);
  const [post] = (await w.call("forum.feed", {}, ANNA)).posts;
  assert.deepEqual([post.body, post.replies, post.latest], ["Lunch on Friday", 0, []]);
  assert.deepEqual((await w.call("forum.get", { postId }, ANNA)).replies, []);
  for (const id of [reply, under]) assert.equal(await failed(w.call("forum.get", { postId: id }, ANNA)), "validation.not_found");
  for (const word of ["pelican", "flamingo"]) assert.deepEqual(await bodies(w, ANNA, { q: word }), []);
  assert.deepEqual(await bodies(w, ANNA, { match: "secret ingredient pelican flamingo" }), []);
});

test("only the person the agent wrote for takes it back, never an agent or a program, and only an agent\u2019s post", async () => {
  const w = world();
  const postId = await byAgent(w, "Hello all");
  const own = (await w.call("forum.post", { body: "Mine", place: "project", projectId: OWN }, BOSS)).post.postId;
  assert.equal(await failed(w.call("forum.take_back", { postId }, agent(w))), "permission.no_grant");
  assert.equal(await failed(w.call("forum.take_back", { postId }, { id: BOSS, forAgent: "agt_rook" })), "permission.no_grant");
  assert.equal(await failed(w.call("forum.take_back", { postId }, ANNA)), "validation.not_found");
  assert.equal(await failed(w.call("forum.take_back", { postId: own }, BOSS)), "validation.not_found");
  assert.equal((await bodies(w, ANNA)).length, 2);
});

test("a chat lists what its agent posted for others to read, to its person only", async () => {
  const w = world();
  const inProject = await byAgent(w, "In the project");
  await byAgent(w, "Just for you", { place: "me" });
  w.advance(1);
  const all = await byAgent(w, "For all", { place: "me" });
  // the door lets an agent post for everyone; the harness has no door, so the row is widened here
  w.db.run("UPDATE forum_post SET place = 'everyone' WHERE id = ?", all);
  await w.call("forum.take_back", { postId: all }, BOSS);
  const { posts } = await w.call("forum.from_chat", { threadId: "thr_1" }, BOSS);
  assert.deepEqual(posts.map((p: { postId: string; place: string; takenBack: boolean; agentId: string }) => [p.postId, p.place, p.takenBack, p.agentId]), [[inProject, "project", false, "agt_rook"], [all, "everyone", true, "agt_rook"]]);
  assert.equal(posts[0].projectId, OWN);
  assert.deepEqual((await w.call("forum.from_chat", { threadId: "thr_1" }, ANNA)).posts, []);
  assert.equal(await failed(w.call("forum.from_chat", { threadId: "thr_1" }, agent(w))), "permission.no_grant");
});

// guard, 27 Dec: Put back shows the words to a place again, so someone removed from it can not do that
test("a person who can no longer open the project can not put a post back into it", async () => {
  const w = world();
  const postId = await byAgent(w, "Quarterly numbers slipped badly");
  await w.call("forum.take_back", { postId }, BOSS);
  w.leave(OWN, BOSS);
  assert.equal(await failed(w.call("forum.take_back", { postId, on: false }, BOSS)), "permission.no_grant");
  assert.deepEqual(await bodies(w, ANNA), []);
});
