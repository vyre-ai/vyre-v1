// Who a post tells: named people and agents, and the agent it answers. Naming somebody never opens the post to them, and the post is saved either way.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ALINA, ME, failed, harness } from "../fixtures/harness.ts";

const P = "prj_site";
const GUEST = "usr_gus";
const LONE = "usr_lone";
const ROOK = "agt_rook";
const WREN = "agt_wren";
const world = () =>
  harness({ projects: { [P]: [ME, ALINA, GUEST] }, guests: [GUEST], usable: { [ROOK]: [ME], [WREN]: [ME, ALINA] }, threads: { thr_p: { projectId: P, reach: "project", people: [ME] } } });
const person = (id: string) => ({ kind: "person", id });
const agent = (id: string) => ({ kind: "agent", id });
type H = ReturnType<typeof world>;
const post = (h: H, mentions: unknown[], more: Record<string, unknown> = {}, who: Parameters<H["call"]>[2] = ME) =>
  h.call("forum.post", { place: "project", projectId: P, body: "Look at this", mentions, ...more }, who);

test("a named person and a named agent are told, and whoever reads the post sees whom it named", async () => {
  const h = world();
  const got = await post(h, [person(ALINA), agent(ROOK), person(ALINA)]);
  assert.deepEqual(got.post.mentions, [person(ALINA), agent(ROOK)]);
  assert.equal(got.notTold, undefined);
  const told = h.told(got.post.postId)!;
  assert.deepEqual([told.people, told.agents, told.person, told.projectId], [[{ id: ALINA }], [ROOK], ME, P]);
});

test("a guest, somebody outside the project and somebody who does not exist are not told, all alike, and the post is saved", async () => {
  const h = world();
  const out = [person(GUEST), person(LONE), person("usr_nobody"), agent("agt_nobody")];
  const got = await post(h, out);
  assert.deepEqual(got.notTold, out);
  assert.equal(got.post.mentions, undefined, "readers see no name that was not told");
  assert.deepEqual(h.told(got.post.postId)!.people, []);
  assert.equal((await h.call("forum.get", { postId: got.post.postId })).post.body, "Look at this");
});

test("a guest is not told of a post for everyone either", async () => {
  const h = world();
  const got = await h.call("forum.post", { place: "everyone", body: "Hello", mentions: [person(GUEST), person(LONE)] });
  assert.deepEqual([got.post.mentions, got.notTold], [[person(LONE)], [person(GUEST)]]);
});

test("an agent is started only by somebody who may give it work, only in a project it may open, and never from a post for everyone", async () => {
  const h = world();
  assert.deepEqual((await post(h, [agent(ROOK)], {}, ALINA)).notTold, [agent(ROOK)]);
  assert.deepEqual((await h.call("forum.post", { place: "everyone", body: "Hi", mentions: [agent(ROOK)] })).notTold, [agent(ROOK)]);
  const shut = harness({ projects: { [P]: [ME] }, usable: { [ROOK]: [ME] }, agentProjects: [] });
  assert.deepEqual((await post(shut, [agent(ROOK)])).notTold, [agent(ROOK)]);
});

test("a post that is only for you tells nobody else, and naming yourself is nothing", async () => {
  const h = world();
  const got = await h.call("forum.post", { place: "me", body: "Note", mentions: [person(ALINA), agent(ROOK), person(ME)] });
  assert.deepEqual([got.post.mentions, got.notTold], [undefined, [person(ALINA), agent(ROOK)]]);
});

test("an agent may name the person it works for, also in a post only for them", async () => {
  const h = world();
  const got = await h.call("forum.post", { place: "me", body: "Done", mentions: [person(ME), agent(ROOK)] }, h.agent(ME, "thr_p"));
  assert.deepEqual([got.post.mentions, got.notTold], [[person(ME)], undefined]);
});

test("an answered agent starts without being named, and is not shown as named", async () => {
  const h = world();
  const first = await post(h, [], {}, h.agent(ME, "thr_p"));
  const got = await h.call("forum.reply", { postId: first.post.postId, body: "Why?" });
  assert.equal(got.post.mentions, undefined);
  assert.deepEqual(h.told(got.post.postId)!.agents, [ROOK]);
});

test("whoever may not give the answered agent work reaches the person it wrote for instead", async () => {
  const h = world();
  const first = await post(h, [], {}, h.agent(ME, "thr_p"));
  const got = await h.call("forum.reply", { postId: first.post.postId, body: "Why?" }, ALINA);
  const told = h.told(got.post.postId)!;
  assert.deepEqual([told.agents, told.people, got.notTold], [[], [{ id: ME, answered: true }], undefined]);
});

test("somebody who left the project after the post is not told of it any more", async () => {
  const h = world();
  const got = await post(h, [person(ALINA)]);
  h.leave(P, ALINA);
  assert.deepEqual(h.told(got.post.postId)!.people, []);
  assert.equal(h.told("pst_gone"), null);
});

test("a person named as an agent, or the other way round, is refused", async () => {
  const h = world();
  assert.equal(await failed(post(h, [{ kind: "agent", id: ALINA }])), "validation.bad_input");
});

test("a closed topic tells the people in it whom a post names, nobody else, and starts no agent", async () => {
  const h = world();
  const named = [person(ALINA), person(LONE), agent(ROOK)];
  const first = await h.call("forum.post", { place: "topic", topic: "Pay", topicFor: "people", topicPeople: [ALINA], body: "Look", mentions: named });
  assert.deepEqual([first.post.mentions, first.notTold], [[person(ALINA)], [person(LONE), agent(ROOK)]], "a topic made by this very post counts too");
  assert.deepEqual([h.told(first.post.postId)!.people, h.told(first.post.postId)!.agents], [[{ id: ALINA }], []]);
  const under = await h.call("forum.reply", { postId: first.post.postId, body: "And this", mentions: named }, ALINA);
  assert.deepEqual([under.post.mentions, under.notTold], [undefined, [person(LONE), agent(ROOK)]]);
  const back = await h.call("forum.reply", { postId: first.post.postId, body: "Yes?", mentions: [person(ME)] }, ALINA);
  assert.deepEqual(h.told(back.post.postId)!.people, [{ id: ME }]);
});

test("a topic only for you tells nobody else, one for everyone tells who works here", async () => {
  const h = world();
  const mine = await h.call("forum.post", { place: "topic", topic: "Mine", topicFor: "me", body: "x", mentions: [person(ALINA)] });
  assert.deepEqual(mine.notTold, [person(ALINA)]);
  const all = await h.call("forum.post", { place: "topic", topic: "News", topicFor: "everyone", body: "x", mentions: [person(ALINA), person(GUEST), agent(ROOK)] });
  assert.deepEqual([all.post.mentions, all.notTold], [[person(ALINA)], [person(GUEST), agent(ROOK)]]);
});

test("somebody in a closed topic who no longer works here is not told", async () => {
  const guests = [GUEST];
  const h = harness({ projects: { [P]: [ME, ALINA] }, guests });
  const got = await h.call("forum.post", { place: "topic", topic: "Pay", topicFor: "people", topicPeople: [ALINA], body: "x", mentions: [person(ALINA)] });
  guests.push(ALINA);
  assert.deepEqual(h.told(got.post.postId)!.people, []);
});

test("an agent that lost the project after the post is not started on it", async () => {
  const agentProjects = [P];
  const h = harness({ projects: { [P]: [ME] }, usable: { [ROOK]: [ME] }, agentProjects });
  const got = await post(h, [agent(ROOK)]);
  assert.deepEqual(h.told(got.post.postId)!.agents, [ROOK]);
  agentProjects.length = 0;
  assert.deepEqual(h.told(got.post.postId)!.agents, []);
});
