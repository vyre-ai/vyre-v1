// A person is heard and an agent's written reply is read aloud: who a spoken line reaches, what is read once, and the notes asked for at the end. No provider, no socket.
import test from "node:test";
import assert from "node:assert/strict";
import * as h from "../handlers/index.ts";
import { consumers } from "../impl.ts";
import { DANA, LEO, MAYA, NOW, OTTO, SCOUT, THREAD, failure, harness } from "../fixtures/harness.ts";

type Post = { threadId: string; body: string; mentions?: Array<{ kind: string; id: string }> };
async function room() {
  const w = harness();
  const id = (await h.start(w.person(DANA), { threadId: THREAD, agentIds: [OTTO, SCOUT] })).huddle["huddleId"] as string;
  await h.bring(w.person(DANA), { huddleId: id, via: "member", member: MAYA });
  w.calls.length = 0;
  w.frames.length = 0;
  return { w, id };
}
const posts = (w: ReturnType<typeof harness>): Post[] => w.calls.filter((c) => c.cap === "chat.post").map((c) => c.input as Post);
const spoken = (w: ReturnType<typeof harness>): string[] => w.calls.filter((c) => c.cap === "talk.speak").map((c) => (c.input as { text: string }).text);
const reply = (id: string, who: string, body: string, at = NOW + 1) => ({ messageId: id, author: { kind: "agent", id: who }, body, createdAt: at });

test("heard: what I say is posted as my own message, to whoever I spoke to", async () => {
  const { w, id } = await room();
  const say = (text: string, k: string) => h.heard(w.person(DANA), { huddleId: id, text, idempotencyKey: k });
  await say("Where are we on the site?", "a");
  await say("Scout, what is the reply rate?", "b");
  await say("Maya, can you take that one?", "c");
  await say("I asked Scout about it yesterday.", "d");
  assert.deepEqual(posts(w).map((p) => p.mentions), [undefined, [{ kind: "agent", id: SCOUT }], [{ kind: "person", id: MAYA }], undefined]);
  assert.deepEqual([...new Set(w.calls.filter((c) => c.cap === "chat.post").map((c) => c.by))], [DANA]);
});

test("heard: refused for an agent, for someone muted and for someone not in the room, and nothing is posted", async () => {
  const { w, id } = await room();
  assert.equal(await failure(() => h.heard(w.agent(OTTO), { huddleId: id, text: "hello there", idempotencyKey: "a" })), "validation.precondition_failed:not_person");
  await h.mute(w.person(DANA), { huddleId: id, on: true });
  assert.equal(await failure(() => h.heard(w.person(DANA), { huddleId: id, text: "hello there", idempotencyKey: "b" })), "validation.precondition_failed:muted");
  assert.equal(await failure(() => h.heard(w.person(LEO), { huddleId: id, text: "hello there", idempotencyKey: "c" })), "validation.precondition_failed:not_in");
  assert.equal(posts(w).length, 0);
});

test("read_reply: an agent's written reply is read aloud once, the headline only", async () => {
  const { w, id } = await room();
  w.answers.messages = [reply("msg_1", OTTO, "**Booked calls** are up. There are 12 this week. The list is below. Row one is the clinic. Row two is the gym.")];
  assert.deepEqual(await h.readReply(w.person(DANA), { huddleId: id, messageId: "msg_1" }), { spoke: true });
  assert.deepEqual(spoken(w), ["Booked calls are up.", "There are 12 this week.", "The list is below."]);
  w.advance(60_000);
  assert.deepEqual(await h.readReply(w.person(MAYA), { huddleId: id, messageId: "msg_1" }), { spoke: false });
  assert.equal(spoken(w).length, 3);
});

test("read_reply: nothing is bought for a person's line, an old line, a stranger agent's or one already said aloud", async () => {
  const { w, id } = await room();
  w.answers.messages = [
    { messageId: "msg_p", author: { kind: "person", id: MAYA }, body: "Read me.", createdAt: NOW + 1 },
    reply("msg_old", OTTO, "From before the huddle.", NOW - 1),
    reply("msg_x", "agt_stranger", "Not in this room."),
    reply("msg_2", OTTO, "Already said."),
  ];
  for (const m of ["msg_p", "msg_old", "msg_x", "msg_missing"]) assert.deepEqual(await h.readReply(w.person(DANA), { huddleId: id, messageId: m }), { spoke: false }, m);
  await h.say(w.agent(OTTO, THREAD), { text: "I will say it myself.", idempotencyKey: "r1" });
  w.advance(60_000);
  assert.deepEqual(await h.readReply(w.person(DANA), { huddleId: id, messageId: "msg_2" }), { spoke: false });
  assert.deepEqual(spoken(w), ["I will say it myself."]);
});

test("read_reply: a reply that arrives while someone else speaks is not lost", async () => {
  const { w, id } = await room();
  w.answers.messages = [reply("msg_1", OTTO, "Twelve calls.")];
  await h.speaking(w.person(MAYA), { huddleId: id, on: true });
  assert.deepEqual(await h.readReply(w.person(DANA), { huddleId: id, messageId: "msg_1" }), { spoke: false });
  await h.speaking(w.person(MAYA), { huddleId: id, on: false });
  assert.deepEqual(await h.readReply(w.person(DANA), { huddleId: id, messageId: "msg_1" }), { spoke: true });
});

test("leave: the last person out asks the chat for notes and tasks, only if something was said", async () => {
  const quiet = await room();
  await h.leave(quiet.w.person(MAYA), { huddleId: quiet.id });
  await h.leave(quiet.w.person(DANA), { huddleId: quiet.id });
  assert.equal(posts(quiet.w).length, 0);

  const { w, id } = await room();
  await h.heard(w.person(DANA), { huddleId: id, text: "We ship on Friday.", idempotencyKey: "a" });
  await h.leave(w.person(MAYA), { huddleId: id });
  assert.equal(posts(w).length, 1, "someone is still in");
  await h.leave(w.person(DANA), { huddleId: id });
  await consumers["huddles.notes"].run(w.host(), w.named("huddle.ended")[0]!);
  assert.equal(posts(w).length, 2);
  assert.match(posts(w)[1]!.body, /notes.*task/s);
});

const heardBy = (w: ReturnType<typeof harness>): string[] => [...new Set(w.frames.filter((f) => f.frame["t"] === "haudio").flatMap((f) => f.to))].sort();

test("a guest never hears an agent: nothing in the chat can be marked for a guest yet", async () => {
  const { w, id } = await room();
  await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "sam@example.com" });
  const token = /\/p\/huddle\/([A-Za-z0-9_-]{43})/.exec(String(w.sent[0]!.input["text"]))![1]!;
  await h.guestAct(w.person(DANA), { token, op: "join", name: "Sam" });
  w.frames.length = 0;
  await h.say(w.agent(OTTO, THREAD), { text: "The price is private.", idempotencyKey: "g1" });
  assert.deepEqual(heardBy(w), [DANA, MAYA].sort());
  assert.equal(w.frames.some((f) => ["hstart", "hend"].includes(String(f.frame["t"])) && f.to.some((x) => x.startsWith("guest:"))), false);
});

test("someone who may no longer open the chat hears nothing more and loses their seat, when an agent speaks", async () => {
  const { w, id } = await room();
  w.readers.delete(MAYA);
  w.frames.length = 0;
  await h.say(w.agent(OTTO, THREAD), { text: "The salary is private.", idempotencyKey: "r1" });
  assert.deepEqual(heardBy(w), [DANA]);
  assert.equal((await h.get(w.person(DANA), { huddleId: id })).huddle!["parties" as never] !== undefined, true);
  assert.equal(w.rows(`SELECT "state" FROM "huddles_party" WHERE "who" = ?`, MAYA)[0]!["state"], "left");
});

test("someone removed from the chat loses their seat at once, with no agent speaking", async () => {
  const { w } = await room();
  w.readers.delete(MAYA);
  const c = consumers["huddles.access_gone"];
  assert.ok(c.on.includes("channel.member_removed") && c.on.includes("grant.revoked"));
  await c.run(w.host(), { name: "channel.member_removed", payload: {} });
  assert.equal(w.rows(`SELECT "state" FROM "huddles_party" WHERE "who" = ?`, MAYA)[0]!["state"], "left");
  assert.equal(w.rows(`SELECT "state" FROM "huddles_party" WHERE "who" = ?`, DANA)[0]!["state"], "in");
});

test("read_reply: nothing is read for an agent that asks, for one that left the room or for a muted one", async () => {
  const { w, id } = await room();
  w.answers.messages = [reply("msg_1", OTTO, "Twelve calls.")];
  assert.equal(await failure(() => h.readReply(w.agent(SCOUT), { huddleId: id, messageId: "msg_1" })), "validation.precondition_failed:not_person");
  await h.mute(w.agent(OTTO), { huddleId: id, on: true });
  assert.deepEqual(await h.readReply(w.person(DANA), { huddleId: id, messageId: "msg_1" }), { spoke: false });
  await h.mute(w.agent(OTTO), { huddleId: id, on: false });
  await h.leave(w.agent(OTTO), { huddleId: id });
  assert.deepEqual(await h.readReply(w.person(DANA), { huddleId: id, messageId: "msg_1" }), { spoke: false });
  assert.equal(spoken(w).length, 0);
});
