// Five ways a huddle went wrong: a voice that changed with who asked, a reading lost to one failure, an agent that stayed after it was removed, notes that depended on who left last, and talk about an agent taken for talk to it.
import test from "node:test";
import assert from "node:assert/strict";
import * as h from "../handlers/index.ts";
import { consumers } from "../impl.ts";
import { DANA, LEO, MAYA, NOW, OTTO, SCOUT, THREAD, harness } from "../fixtures/harness.ts";

type W = ReturnType<typeof harness>;
async function room() {
  const w = harness();
  const id = (await h.start(w.person(DANA), { threadId: THREAD, agentIds: [OTTO, SCOUT] })).huddle["huddleId"] as string;
  await h.bring(w.person(DANA), { huddleId: id, via: "member", member: MAYA });
  w.calls.length = 0;
  return { w, id };
}
const reply = (id: string, who: string, body: string) => ({ messageId: id, author: { kind: "agent", id: who }, body, createdAt: NOW + 1 });
const notes = (w: W) => w.calls.filter((c) => c.cap === "chat.post" && /notes/.test(String((c.input as { body: string }).body)));
const state = (w: W, who: string) => w.rows(`SELECT "state" FROM "huddles_party" WHERE "who" = ?`, who)[0]!["state"];
/** What the host does after the write: every huddle that ended is handed to the notes consumer. */
async function ended(w: W) {
  for (const e of w.named("huddle.ended")) await consumers["huddles.notes"].run(w.host(), e);
}

test("an agent has one voice, whoever asks for the reading", async () => {
  const { w, id } = await room();
  // Dana sees an agent with a chosen voice that Maya cannot see
  w.answers.hidden = { [MAYA]: ["agt_quill"] };
  w.agentList.push({ id: "agt_quill", name: "Quill", voice: (await import("../../../lib/speech.ts")).voiceFor(OTTO) });
  w.answers.messages = [reply("msg_1", OTTO, "One."), reply("msg_2", OTTO, "Two.")];
  await h.readReply(w.person(DANA), { huddleId: id, messageId: "msg_1" });
  w.advance(60_000);
  await h.readReply(w.person(MAYA), { huddleId: id, messageId: "msg_2" });
  const voices = w.calls.filter((c) => c.cap === "talk.speak").map((c) => (c.input as { voice: string }).voice);
  assert.equal(voices.length, 2);
  assert.equal(voices[0], voices[1]);
});

test("a reading that failed can be asked for again, and is still read only once", async () => {
  const { w, id } = await room();
  w.answers.messages = [reply("msg_1", OTTO, "Twelve calls.")];
  w.answers.speak = new Error("provider 503");
  await assert.rejects(h.readReply(w.person(DANA), { huddleId: id, messageId: "msg_1" }));
  w.answers.speak = null;
  assert.deepEqual(await h.readReply(w.person(DANA), { huddleId: id, messageId: "msg_1" }), { spoke: true });
  w.advance(60_000);
  assert.deepEqual(await h.readReply(w.person(MAYA), { huddleId: id, messageId: "msg_1" }), { spoke: false });
});

test("an agent removed from the chat leaves its huddle, and is not called back by name", async () => {
  const { w, id } = await room();
  w.answers.messages = [reply("msg_1", OTTO, "Twelve calls.")];
  const c = consumers["huddles.access_gone"];
  assert.ok(c.on.includes("agent.disengaged"));
  await c.run(w.host(), { name: "agent.disengaged", payload: { threadId: THREAD, agentId: OTTO } });
  assert.equal(state(w, OTTO), "left");
  assert.equal(state(w, SCOUT), "in");
  assert.deepEqual(await h.readReply(w.person(DANA), { huddleId: id, messageId: "msg_1" }), { spoke: false });
  await h.heard(w.person(DANA), { huddleId: id, text: "Otto, speak up please", idempotencyKey: "a" });
  assert.equal((w.calls.find((x) => x.cap === "chat.post")!.input as { mentions?: unknown }).mentions, undefined);
});

test("notes are asked for when the last person is removed from the chat", async () => {
  const { w, id } = await room();
  await h.heard(w.person(DANA), { huddleId: id, text: "We ship on Friday.", idempotencyKey: "a" });
  await h.leave(w.person(DANA), { huddleId: id });
  w.readers.delete(MAYA);
  await consumers["huddles.access_gone"].run(w.host(), { name: "grant.revoked", payload: {} });
  await ended(w);
  assert.equal(notes(w).length, 1);
  assert.equal(notes(w)[0]!.by, DANA, "posted as someone who was there and may still open the chat");
});

test("notes are asked for when a guest leaves last", async () => {
  const { w, id } = await room();
  await h.bring(w.person(DANA), { huddleId: id, via: "email", contact: "sam@example.com" });
  const token = /\/p\/huddle\/([A-Za-z0-9_-]{43})/.exec(String(w.sent[0]!.input["text"]))![1]!;
  await h.guestAct(w.person(DANA), { token, op: "join", name: "Sam" });
  await h.heard(w.person(DANA), { huddleId: id, text: "We ship on Friday.", idempotencyKey: "a" });
  await h.leave(w.person(DANA), { huddleId: id });
  await h.leave(w.person(MAYA), { huddleId: id });
  await h.guestAct(w.person(LEO), { token, op: "leave" });
  await ended(w);
  assert.equal(notes(w).length, 1);
  assert.ok([DANA, MAYA].includes(notes(w)[0]!.by));
});

test("an agent of the chat can be brought into a running huddle, one that is not in the chat cannot", async () => {
  const { w, id } = await room();
  // as on a real server: the general access check says no to every agent that acts for nobody
  await h.leave(w.agent(OTTO), { huddleId: id });
  w.readers.delete(OTTO);
  await h.bring(w.person(DANA), { huddleId: id, via: "member", member: OTTO });
  assert.equal(state(w, OTTO), "in");
  await assert.rejects(async () => h.bring(w.person(DANA), { huddleId: id, via: "member", member: "agt_stranger" }));
});
