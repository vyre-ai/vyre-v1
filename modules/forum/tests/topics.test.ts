// Topics: made by naming one while posting, for everyone, some people or only me, and nothing of a closed one is seen from outside: not a post, not its name, not a count.
// @reads /generated/registry.json
import test from "node:test";
import assert from "node:assert/strict";
import { ALINA, failed, harness, ME, OUTSIDE } from "../fixtures/harness.ts";
import { readers } from "../handlers/readers.ts";
import type { Who } from "../fixtures/harness.ts";

const CALLS = "prj_calls",
  SAM = "usr_sam",
  GUEST = "usr_guest";
const world = () =>
  harness({
    projects: { [CALLS]: [ME, ALINA] },
    guests: [GUEST],
    threads: { thr_open: {}, thr_both: { reach: "people", people: [ME, ALINA] } },
  });
type World = ReturnType<typeof world>;

const into = (topic: string, more: Record<string, unknown> = {}) => ({ place: "topic", topic, body: `About ${topic}`, ...more });
const make = async (w: World, name: string, more: Record<string, unknown> = {}, who: string | Who = ME) => (await w.call("forum.post", into(name, more), who)).post;
const secret = (w: World) => make(w, "Salaries", { topicFor: "people", topicPeople: [ALINA], body: "the pay round words" });
const names = async (w: World, who: string | Who) => (await w.call("forum.topics", {}, who)).topics.map((t: { name?: string }) => t.name);
const bodies = async (w: World, who: string | Who, input: Record<string, unknown> = {}) =>
  (await w.call("forum.feed", input, who)).posts.map((p: { body: string }) => p.body);

test("naming a topic while posting makes it, and the same name posts into the same one, whatever the capitals", async () => {
  const w = world();
  const a = await make(w, "Offsite  in May");
  w.advance(1);
  const b = await make(w, "offsite in may", {}, ALINA);
  assert.equal(a.place, "topic");
  assert.deepEqual(a.topic, { topicId: a.topic.topicId, name: "Offsite in May", for: "everyone" });
  assert.equal(b.topic.topicId, a.topic.topicId);
  const listed = (await w.call("forum.topics", {}, SAM)).topics;
  assert.equal(listed.length, 1);
  assert.equal(listed[0].lastAt, b.createdAt);
  assert.deepEqual(await bodies(w, SAM, { topicId: a.topic.topicId }), ["About offsite in may", "About Offsite  in May"]);
});

test("a topic for some people is not there for anybody else: no post, no name, no search hit, and the same words as for none", async () => {
  const w = world();
  const p = await secret(w);
  assert.deepEqual(await names(w, ALINA), ["Salaries"]);
  assert.deepEqual(await bodies(w, ALINA), ["the pay round words"]);
  assert.deepEqual(await names(w, SAM), []);
  for (const input of [{}, { q: "pay round" }, { match: "the pay round words" }]) assert.deepEqual(await bodies(w, SAM, input), []);
  const none = "top_" + "0".repeat(26);
  for (const topicId of [p.topic.topicId, none]) {
    assert.equal(await failed(w.call("forum.feed", { topicId }, SAM)), "validation.not_found");
    assert.equal(await failed(w.call("forum.post", { place: "topic", topicId, body: "let me in" }, SAM)), "validation.not_found");
    assert.equal(await failed(w.call("forum.follow", { topicId, state: "follow" }, SAM)), "validation.not_found");
  }
  for (const cap of ["forum.get", "forum.reply", "forum.react"])
    assert.equal(await failed(w.call(cap, { postId: p.postId, ...(cap === "forum.reply" ? { body: "x" } : cap === "forum.react" ? { reaction: "thanks" } : {}) }, SAM)), "validation.not_found");
});

test("typing the name of a topic you cannot see gives you one of your own, and tells you nothing", async () => {
  const w = world();
  const theirs = await secret(w);
  w.advance(1);
  const mine = await make(w, "salaries", {}, SAM);
  assert.notEqual(mine.topic.topicId, theirs.topic.topicId);
  assert.deepEqual(await names(w, SAM), ["salaries"]);
  assert.deepEqual(await bodies(w, SAM), ["About salaries"]);
});

test("two first posts at the same moment make one topic, not two of the same name", async () => {
  const w = world();
  const kinds: [string, Record<string, unknown>][] = [["Fair", {}], ["Fair for me", { topicFor: "me" }], ["Fair for us", { topicFor: "people", topicPeople: [ALINA] }]];
  for (const [name, more] of kinds) {
    const [a, b] = await Promise.all([make(w, name, more), make(w, name, more)]);
    assert.equal(a.topic.topicId, b.topic.topicId, name);
  }
  assert.equal((await names(w, ME)).length, 3);
});

test("two first posts of one name for different people make two topics: nobody lands among other readers", async () => {
  const w = world();
  const [a, b] = await Promise.all([make(w, "Fair", { topicFor: "people", topicPeople: [ME] }, SAM), make(w, "Fair", { topicFor: "people" })]);
  assert.notEqual(a.topic.topicId, b.topic.topicId);
  assert.deepEqual(await bodies(w, SAM), ["About Fair"], "Sam reads their own post and not the other");
});

test("when two topics you see have the name, nothing is posted and you are told which there are", async () => {
  const w = world();
  const open = await make(w, "Ideas", { topicFor: "everyone" }, SAM);
  w.advance(1);
  const shared = await make(w, "Ideas", { topicFor: "people", topicPeople: [ALINA] });
  const hidden = await make(w, "Ideas", { topicFor: "me" }, SAM);
  const err = await w.call("forum.post", into("ideas", { body: "which one" })).then(() => null, (e: { error: { code: string; details: unknown } }) => e.error);
  assert.equal(err?.code, "validation.precondition_failed");
  assert.deepEqual(err?.details, {
    reason: "which_topic",
    topics: [
      { topicId: shared.topic.topicId, name: "Ideas", for: "people", person: ME, people: [ALINA, ME].sort() },
      { topicId: open.topic.topicId, name: "Ideas", for: "everyone", person: SAM },
    ],
  });
  assert.ok(!JSON.stringify(err).includes(hidden.topic.topicId), "Sam's own one is not named");
  assert.ok(!(await bodies(w, ME)).includes("which one"));
  const p = (await w.call("forum.post", { place: "topic", topicId: open.topic.topicId, body: "this one" })).post;
  assert.equal(p.topic.topicId, open.topic.topicId);
  assert.equal((await make(w, "ideas", { topicFor: "people" })).topic.topicId, shared.topic.topicId, "saying who it is for is enough when only one fits");
});

test("a name with the people named goes only to the topic of exactly those people", async () => {
  const w = world();
  const theirs = await make(w, "Pay", { topicFor: "people", topicPeople: [ME, ALINA] }, SAM);
  const us = { topicFor: "people", topicPeople: [ALINA] };
  const ours = await make(w, "Pay", us);
  assert.notEqual(ours.topic.topicId, theirs.topic.topicId);
  assert.equal((await make(w, "Pay", us)).topic.topicId, ours.topic.topicId);
  assert.deepEqual(await bodies(w, SAM), ["About Pay"], "Sam reads none of the two for us");
});

test("a key typed as the name of a topic is not kept", async () => {
  const w = world();
  const key = "ghp_" + "aB3dE5gH7j".repeat(4).slice(0, 36);
  const p = await make(w, `Use ${key}`, { body: "hello" });
  assert.ok(!JSON.stringify([p, await w.call("forum.topics", {}), w.db.all("SELECT * FROM forum_topic")]).includes(key));
});

test("a topic only for me is read by nobody else, and a reply stays in its topic", async () => {
  const w = world();
  const p = await make(w, "Diary", { topicFor: "me" });
  const r = (await w.call("forum.reply", { postId: p.postId, body: "and more" })).post;
  assert.equal(r.topic.topicId, p.topic.topicId);
  assert.deepEqual(await names(w, ALINA), []);
  assert.equal(await failed(w.call("forum.get", { postId: r.postId }, ALINA)), "validation.not_found");
});

test("only people who work here can be put in a topic, and it says nothing about who else there is", async () => {
  const w = world();
  assert.equal(await failed(w.call("forum.post", into("Board", { topicFor: "people", topicPeople: [GUEST] }))), "validation.bad_input");
  assert.deepEqual(await names(w, ME), [], "nothing was made");
});

test("an agent reads no closed topic in any chat, nor does an app from outside", async () => {
  const w = world();
  const p = await secret(w);
  await make(w, "Diary", { topicFor: "me" });
  await make(w, "Lunch");
  for (const who of [w.agent(ME, "thr_open"), w.agent(ME, "thr_both"), { id: OUTSIDE, kind: "agent", actingFor: ME } as Who]) {
    assert.deepEqual(await bodies(w, who), ["About Lunch"]);
    assert.deepEqual(await names(w, who), ["Lunch"]);
    assert.equal(await failed(w.call("forum.get", { postId: p.postId }, who)), "validation.not_found");
  }
});

test("an agent writes a topic only for its person: never for everyone, never into a topic shared with others", async () => {
  const w = world();
  await secret(w);
  await make(w, "Lunch");
  const rook = w.agent(ME, "thr_open");
  assert.equal(await failed(w.call("forum.post", into("Lunch"), rook)), "permission.no_grant");
  assert.equal(await failed(w.call("forum.post", into("New one", { topicFor: "everyone" }), rook)), "permission.no_grant");
  assert.equal(await failed(w.call("forum.post", into("New one", { topicFor: "people", topicPeople: [ALINA] }), rook)), "permission.no_grant");
  const a = await make(w, "Salaries", {}, rook);
  const b = await make(w, "Salaries", {}, rook);
  assert.equal(a.topic.for, "me", "not the shared one of the same name");
  assert.equal(b.topic.topicId, a.topic.topicId, "and only one of its own");
  assert.deepEqual((await names(w, ALINA)).sort(), ["Lunch", "Salaries"]);
});

test("follow and mute are each person's own, on a topic or a project", async () => {
  const w = world();
  const p = await make(w, "Lunch");
  await w.call("forum.post", { body: "calls", place: "project", projectId: CALLS });
  await w.call("forum.follow", { topicId: p.topic.topicId, state: "mute" });
  await w.call("forum.follow", { projectId: CALLS, state: "follow" });
  const mine = async (who: string) => (await w.call("forum.topics", {}, who)).topics.map((t: { projectId?: string; yours?: string }) => [t.projectId ?? "lunch", t.yours ?? "-"]).sort();
  assert.deepEqual(await mine(ME), [["lunch", "mute"], [CALLS, "follow"]]);
  assert.deepEqual(await mine(ALINA), [["lunch", "-"], [CALLS, "-"]]);
  await w.call("forum.follow", { topicId: p.topic.topicId, state: "none" });
  assert.deepEqual(await mine(ME), [["lunch", "-"], [CALLS, "follow"]]);
  assert.equal(await failed(w.call("forum.follow", { projectId: CALLS, state: "follow" }, SAM)), "validation.not_found");
  assert.equal(await failed(w.call("forum.follow", { projectId: CALLS, state: "follow" }, w.agent(ME, "thr_open"))), "permission.no_grant");
});

test("an agent is not told that two topics are called the same: it writes in its person's own", async () => {
  const w = world();
  await make(w, "Salaries", { topicFor: "people", topicPeople: [ALINA] });
  await make(w, "Salaries", { topicFor: "people", topicPeople: [SAM] });
  assert.equal(await failed(w.call("forum.post", into("Salaries"), ME)), "validation.precondition_failed", "a person says which one");
  assert.equal((await make(w, "Salaries", {}, w.agent(ME, "thr_open"))).topic.for, "me");
});

test("the door asks nobody about a post that can never go through, and knows that one in a topic is read by its person alone", async () => {
  const w = world();
  const shared = await secret(w);
  const lunch = await make(w, "Lunch");
  const own = await make(w, "Diary", { topicFor: "me" });
  const before = await names(w, ME);
  const door = (cap: string, input: Record<string, unknown>) => readers({ ...w.ctx(cap, ME), everyone: () => [ME, ALINA, SAM] }, { cap, person: ME, agent: "agt_rook", thread: "thr_open", input });
  const post = (input: Record<string, unknown>) => door("forum.post", { place: "topic", ...input });
  for (const input of [{ topicId: lunch.topic.topicId }, { topic: "Lunch" }, { topic: "New one", topicFor: "everyone" }, { topic: "New one", topicFor: "people", topicPeople: [ALINA] }])
    assert.equal(await failed(post(input)), "permission.no_grant", JSON.stringify(input));
  for (const topicId of [shared.topic.topicId, "top_" + "0".repeat(26)]) assert.equal(await failed(post({ topicId })), "validation.not_found");
  assert.equal(await failed(door("forum.reply", { postId: lunch.postId })), "permission.no_grant");
  assert.equal(await failed(door("forum.reply", { postId: shared.postId })), "validation.not_found");
  // the shared topic of that name is not where it goes, so the person is not asked as if it were
  for (const input of [{ topic: "Salaries" }, { topic: "Diary" }, { topicId: own.topic.topicId }]) assert.deepEqual(await post(input), [ME], JSON.stringify(input));
  assert.deepEqual(await names(w, ME), before, "asking makes no topic");
});
