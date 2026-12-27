// An agent's post that others would read: what the door is told before it asks the person, and what it is not told.
// @reads /generated/registry.json
import test from "node:test";
import assert from "node:assert/strict";
import { failed, harness } from "../fixtures/harness.ts";
import { wider } from "../handlers/wider.ts";

const BOSS = "usr_boss", ANNA = "usr_anna", BEN = "usr_ben", GUEST = "usr_guest", OWN = "prj_own", OTHER = "prj_other", CLOSED = "prj_closed";
const world = () => harness({ projects: { [OWN]: [BOSS, ANNA], [OTHER]: [BOSS, BEN, GUEST], [CLOSED]: [ANNA] }, guests: [GUEST], threads: { thr_1: { projectId: OWN, reach: "project", people: [BOSS] } } });
type World = ReturnType<typeof world>;
const ask = (w: World, input: Record<string, unknown>, person = BOSS) =>
  wider({ ...w.ctx("forum.post", person), everyone: () => [BOSS, ANNA, BEN, GUEST] }, { person, agent: "agt_rook", thread: "thr_1", input: { body: "Hello", ...input } });
const topic = async (w: World, name: string, topicFor: string, by = BOSS, topicPeople?: string[]): Promise<string> =>
  (await w.call("forum.post", { place: "topic", topic: name, topicFor, body: "First", ...(topicPeople ? { topicPeople } : {}) }, by)).post.topic.topicId;

test("a post only the person reads, or in the project of its chat, needs no yes", async () => {
  const w = world();
  await topic(w, "Mine", "me");
  for (const i of [{}, { place: "me" }, { place: "project", projectId: OWN }, { topic: "Mine" }, { topic: "Brand new" }, { topic: "Mine", topicFor: "me" }]) assert.equal(await ask(w, i), null, JSON.stringify(i));
});

test("a post for everyone, or in another project, says who will read it, and counts no guest", async () => {
  const w = world();
  assert.deepEqual(await ask(w, { place: "everyone" }), { input: { place: "everyone", body: "Hello" }, readers: null });
  assert.deepEqual(await ask(w, { place: "project", projectId: OTHER }), { input: { place: "project", projectId: OTHER, body: "Hello" }, readers: [BOSS, BEN], project: "Title of prj_other" });
});

test("a shared topic named without its readers is pinned by its id, and its readers are told", async () => {
  const w = world();
  const all = await topic(w, "News", "everyone", ANNA);
  const few = await topic(w, "Salaries", "people", BOSS, [ANNA]);
  assert.deepEqual(await ask(w, { topic: "news" }), { input: { place: "topic", topicId: all, body: "Hello" }, readers: null, topic: { name: "News", isNew: false } });
  assert.deepEqual(await ask(w, { place: "topic", topic: "Salaries" }), { input: { place: "topic", topicId: few, body: "Hello" }, readers: [ANNA, BOSS], topic: { name: "Salaries", isNew: false } });
});

test("a new topic for others names its people in full, so a later topic of that name is not taken for it", async () => {
  const w = world();
  assert.deepEqual(await ask(w, { topic: "Plan", topicFor: "people", topicPeople: [ANNA] }), {
    input: { place: "topic", topic: "Plan", topicFor: "people", topicPeople: [ANNA, BOSS], body: "Hello" }, readers: [ANNA, BOSS], topic: { name: "Plan", isNew: true },
  });
});

test("what the person could not post themselves is refused before anybody is asked", async () => {
  const w = world();
  const hidden = await topic(w, "Secret", "people", ANNA, [BEN]);
  assert.equal(await failed(ask(w, { place: "project", projectId: CLOSED })), "validation.not_found");
  assert.equal(await failed(ask(w, { topicId: hidden })), "validation.not_found");
  assert.equal(await failed(ask(w, { place: "everyone" }, GUEST)), "permission.no_grant");
  assert.equal(await failed(ask(w, { place: "everyone", body: " " })), "validation.bad_input");
  assert.equal(await failed(ask(w, { place: "everyone", choices: ["A", "A"] })), "validation.bad_input");
  assert.equal(await failed(ask(w, { place: "everyone", files: [{ name: "a", data: "" }] })), "validation.bad_input");
  assert.equal(await failed(ask(w, { place: "everyone", skill: "x", jobs: [{ taskId: "tsk_1", ok: true }] })), "permission.no_grant");
});

test("two shared topics of one name are refused without telling the agent which there are, but the person's own is taken", async () => {
  const w = world();
  await topic(w, "Twin", "everyone", ANNA);
  const few = await topic(w, "Twin", "people", BOSS, [BEN]);
  await assert.rejects(ask(w, { topic: "Twin" }), (e: unknown) => {
    assert.match(JSON.stringify(e), /More than one topic/);
    return !JSON.stringify(e).includes(few);
  });
  await topic(w, "Twin", "me");
  assert.equal(await ask(w, { topic: "Twin" }), null);
});

test("a key in the words is gone before the card is made", async () => {
  const key = ["sk", "ant", "api03", "a".repeat(40)].join("-");
  const r = await ask(world(), { place: "everyone", body: `Use ${key}`, more: `Again ${key}` });
  assert.ok(!JSON.stringify(r).includes(key));
});

test("what is remembered about the person alone, or was typed far back in a private chat, is not repeated", async () => {
  const secret = "between us the Hargrove offer drops to forty thousand if they stall";
  const typed = [secret, ...Array.from({ length: 450 }, (_, k) => `line number ${k}`), "tell the team"];
  const w = harness({ projects: { [OWN]: [BOSS, ANNA] }, threads: { thr_1: { people: [BOSS] } }, typed, facts: ["sees the cardiologist every second Thursday"] });
  for (const i of [{ body: `Heads up: ${secret}.` }, { body: "Which day?", choices: ["sees the cardiologist every second Thursday", "Other"] }, { place: "topic", topic: "sees the cardiologist every second Thursday", topicFor: "everyone" }])
    await assert.rejects(ask(w, { place: "everyone", ...i }), /in private/, JSON.stringify(i));
});

test("only the line the person just asked with is left out: not the newest line of their other chats, and not nothing", async () => {
  const other = "between us the Hargrove offer drops to forty thousand if they stall";
  const asked = "please tell the whole team the office is closed on Friday afternoon";
  const w = harness({ projects: { [OWN]: [BOSS, ANNA] }, threads: { thr_1: { people: [BOSS] } }, typed: [{ threadId: "thr_1", text: asked }, { threadId: "thr_2", text: other }] });
  await assert.rejects(ask(w, { place: "everyone", body: other }), /in private/);
  await ask(w, { place: "everyone", body: asked });
});

test("a reply takes no file from an agent, by its own rule", async () => {
  const w = world();
  const parent = (await w.call("forum.post", { place: "everyone", body: "Question" }, ANNA)).post.postId as string;
  assert.equal(await failed(ask(w, { postId: parent, files: [{ name: "a", data: "aGk=" }] })), "validation.bad_input");
});
