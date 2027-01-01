// A heart in a chat that others read (design part 38): the lesson is the project's, and nothing reaches somebody who could not read it in the chat.
import test from "node:test";
import assert from "node:assert/strict";
import { factsList, pointer } from "../handlers/facts.ts";
import { learnHeart } from "../handlers/hearts.ts";
import { chatLearningSet } from "../handlers/learn.ts";
import { asPerson, NOW } from "../fixtures/harness.ts";
import { THREAD, DANA, OMAR, AGENT, HEART, ACCOUNT, ANSWER, LESSON, person, prompts, rig, lessons, PROJECT } from "../fixtures/heart-rig.ts";

test("in a project chat the lesson is the project's, says who gave the heart, and the others' answers hear it too", async () => {
  const { h, react, learn } = rig(PROJECT);
  await react();
  assert.equal((await learn()).kept, true);
  const row = lessons(h)[0]!;
  assert.deepEqual(
    [row["layer"], row["agent_id"], row["place_kind"], row["place_id"], row["source_person"], row["msg_id"]],
    ["agent", AGENT, "project", "prj_harlow", DANA, "msg_2"],
  );
  assert.equal((await factsList(h.ctx, { agentId: AGENT, kind: "lesson" })).facts[0]!.lesson!.scope, "space");
  const omar = asPerson(h, { kind: "person", id: OMAR }, { respond: h.respond });
  const heard = await pointer(omar.ctx, { threadId: THREAD, agentId: AGENT, text: "Write something about November" });
  assert.ok(heard.lines.some((l) => l.fact?.includes(LESSON)));
  await react(true);
  assert.equal(lessons(h).length, 0);
});

test("a project lesson is not sent to a chat in another place", async () => {
  const { h, react, learn } = rig(PROJECT);
  await react();
  await learn();
  h.respond["threads.get"] = (i) => ({
    thread: { threadId: i["threadId"], kind: "chat", starter: DANA, agents: [{ agentId: AGENT, mode: "lead" }], members: [person(DANA)] },
  });
  const heard = await pointer(h.ctx, { threadId: "thr_else", agentId: AGENT, text: "Write something about November" });
  assert.equal(heard.lines.length, 0);
});

test("in a chat others read, a lesson may only use words already on the screen", async () => {
  const { h, react, learn } = rig({
    ...PROJECT,
    complete: () => ({ text: JSON.stringify({ lesson: "Never mention Sara's salary" }), tokensIn: 1, tokensOut: 1 }),
  });
  await react();
  assert.equal((await learn()).kept, false);
  assert.equal(lessons(h).length, 0);
});

test("an answer from before someone joined is not handed to them as a lesson", async () => {
  const { h, react, learn } = rig({ ...PROJECT, joinedAt: { [OMAR]: NOW } });
  await react();
  assert.equal((await learn()).kept, false);
  assert.equal(lessons(h).length, 0);
  assert.equal(prompts.length, 0);
});

test("the giver's line from before someone joined is left out of what the AI reads", async () => {
  const { react, learn } = rig({ ...PROJECT, joinedAt: { [OMAR]: NOW - 1500 } });
  await react();
  await learn();
  assert.equal(prompts.length, 1, "the answer itself was read by both");
  assert.doesNotMatch(prompts[0]!, /How did October close/);
});

test("in a chat others read, a line the giver called private is left out of what the AI reads", async () => {
  const { react, learn } = rig({ ...PROJECT, asked: "Between us: Sara leaves in May. How did October close?" });
  await react();
  await learn();
  assert.equal(prompts.length, 1);
  assert.doesNotMatch(prompts[0]!, /Sara leaves/);
});

test("the chat is set to not be remembered while the AI is still answering: nothing is kept", async () => {
  const { h, react, learn } = rig({
    complete: async () => {
      await chatLearningSet(h.ctx, { threadId: THREAD, remember: false });
      return { text: JSON.stringify({ lesson: LESSON }), tokensIn: 1, tokensOut: 1 };
    },
  });
  await react();
  assert.equal((await learn()).why, "forgotten");
  assert.equal(prompts.length, 1);
  assert.equal(h.rows("SELECT * FROM memory_facts").length, 0);
});

test("a lesson known only in a closed chat of the project does not count as known in the open one", async () => {
  const LEE = "usr_lee";
  const { h, react } = rig(PROJECT);
  const closed = h.respond["threads.get"]!;
  h.respond["threads.get"] = (i) => {
    const r = closed(i) as { thread: { members: unknown[] } };
    if (i["threadId"] !== THREAD) r.thread.members = [DANA, OMAR, LEE].map(person);
    return r;
  };
  h.respond["chat.message.get"] = (i) => ({
    message: { ...i, threadSeq: 2, kind: "agent", author: { kind: "agent", id: AGENT }, body: ANSWER, createdAt: NOW - 1000 },
  });
  const heart = async (threadId: string, messageId: string) => {
    await react(false, { payload: { messageId, threadId, emoji: HEART, removed: false } });
    return learnHeart(h.ctx, { threadId, messageId, account: ACCOUNT });
  };
  assert.equal((await heart(THREAD, "msg_2")).kept, true);
  assert.equal((await heart("thr_open", "msg_9")).kept, true, "the open chat gets its own");
  assert.equal((await heart("thr_open", "msg_10")).why, "duplicate", "known there now: kept once");
  assert.equal(lessons(h).length, 2);
  const lee = asPerson(h, { kind: "person", id: LEE }, {
    respond: {
      ...h.respond,
      "threads.get": (i) => {
        if (i["threadId"] === THREAD) throw Object.assign(new Error("no"), { code: "resource.not_found" });
        return h.respond["threads.get"]!(i);
      },
    },
  });
  const heard = await pointer(lee.ctx, { threadId: "thr_open", agentId: AGENT, text: "Write something about November" });
  assert.equal(heard.lines.filter((l) => l.fact?.includes(LESSON)).length, 1);
});

test("the lesson already known here is removed while memory looks up who reads the chat: the heart makes its own", async () => {
  const { h, react, learn } = rig(PROJECT);
  await react();
  const first = (await learn()).lesson!.factId;
  const agentOf = h.respond["agents.get"]!;
  h.respond["agents.get"] = (i) => {
    if (prompts.length === 2) h.db.run("UPDATE memory_facts SET trashed_at = ? WHERE id = ?", NOW, first);
    return agentOf(i);
  };
  await react(false, { payload: { messageId: "msg_9", threadId: THREAD, emoji: HEART, removed: false } });
  const second = await learn(h, ACCOUNT, "msg_9");
  assert.equal(second.kept, true);
  assert.notEqual(second.lesson!.factId, first);
});
