// Every other place a person writes in a chat: a key typed there is kept in their own Vault, and only its name is stored, sent on or told to the agent.
import test from "node:test";
import assert from "node:assert/strict";
import { DRAFTER, INTAKE, failure } from "../fixtures/harness.ts";
import { KEY, room } from "../fixtures/pasted-room.ts";
import { agentCreate, agentSettingsSet, poke } from "../handlers/addsheet.ts";
import { continueSeated } from "../handlers/continue-seated.ts";
import { remember } from "../handlers/remember.ts";
import { update } from "../handlers/g24a.ts";
import { channelsUpdate } from "../handlers/g24b.ts";
import { g24dHandlers as g } from "../handlers/g24d.ts";
import { fork } from "../handlers/g27.ts";
import { makeTask } from "../handlers/make-task.ts";
import { post } from "../handlers/post.ts";
import { answerBlock, approvePlan, channelsCreate, makeChannel } from "../handlers/thread.ts";

type Room = Awaited<ReturnType<typeof room>>;
/** The key is in the Vault once, its name stands where the key stood, and no table or event holds the key. */
function kept(r: Room, words: (name: string) => string): void {
  assert.deepEqual(r.items.map((i) => i.value), [KEY]);
  assert.equal(r.all().includes(KEY), false, "the chat still holds the key");
  assert.ok(r.all().includes(words(r.items[0]!.handle)), "the name does not stand in its place");
}
const OPTIONS = [{ key: "a", label: "Yes" }, { key: "b", label: "No" }];

test("a key typed as the answer to a question, in each way an answer can be written", async () => {
  const ways: [mode: "free" | "single" | "multi", answer: unknown][] = [
    ["free", `it is ${KEY}`],
    ["free", { keys: [], text: `it is ${KEY}` }],
    ["single", { other: `it is ${KEY}` }],
    ["multi", ["a", { other: `it is ${KEY}` }]],
  ];
  for (const [mode, answer] of ways) {
    const r = await room();
    const { blockId } = r.hn.seedQuestion(r.threadId, { mode, options: OPTIONS, allowOther: true });
    const input = { threadId: r.threadId, blockId, answer };
    await answerBlock(r.hn.ctx, input);
    kept(r, (name) => `it is ${name}`);
    assert.deepEqual(await answerBlock(r.hn.ctx, input), { ok: true }, "sent again, it is the same answer");
    assert.equal(r.items.length, 1);
    assert.equal(await failure(() => answerBlock(r.hn.ctx, { ...input, answer: mode === "free" ? "no" : "b" })), "validation.precondition_failed");
  }
});

test("an answer whose key can not be kept leaves the question open", async () => {
  const r = await room({ refuses: true });
  const { blockId } = r.hn.seedQuestion(r.threadId, { mode: "free" });
  assert.equal(await failure(() => answerBlock(r.hn.ctx, { threadId: r.threadId, blockId, answer: KEY })), "validation.precondition_failed");
  assert.equal(r.hn.rows("SELECT state FROM chat_block WHERE id = ?", blockId)[0]!["state"], "waiting");
  assert.equal(r.all().includes(KEY), false);
});

test("two answers at the same moment: the first one stands, the other is told it came too late", async () => {
  const r = await room();
  const { blockId } = r.hn.seedQuestion(r.threadId, { mode: "free" });
  const slow = answerBlock(r.hn.ctx, { threadId: r.threadId, blockId, answer: `it is ${KEY}` });
  await answerBlock(r.hn.ctx, { threadId: r.threadId, blockId, answer: "no key" });
  assert.equal(await failure(() => slow), "validation.precondition_failed");
  assert.equal(r.hn.rows("SELECT answer FROM chat_block WHERE id = ?", blockId)[0]!["answer"], JSON.stringify("no key"));
});

test("a key written into a step of a plan", async () => {
  const r = await room();
  const { planId, stepIds } = r.hn.seedPlan(r.threadId);
  await approvePlan(r.hn.ctx, { threadId: r.threadId, planId, edits: [{ stepId: stepIds[0]!, text: `sign in with ${KEY}` }] });
  kept(r, (name) => `sign in with ${name}`);
});

test("a plan sent back while its changes were being kept stays sent back", async () => {
  const r = await room();
  const { planId, stepIds } = r.hn.seedPlan(r.threadId);
  const slow = approvePlan(r.hn.ctx, { threadId: r.threadId, planId, edits: [{ stepId: stepIds[0]!, text: `sign in with ${KEY}` }] });
  await g["chat.plan.reject"](r.hn.ctx, { threadId: r.threadId, planId });
  assert.equal(await failure(() => slow), "validation.precondition_failed");
  assert.equal(r.hn.rows("SELECT state FROM chat_plan WHERE id = ?", planId)[0]!["state"], "rejected");
});

test("a key in the reason a plan is sent back", async () => {
  const r = await room();
  const { planId } = r.hn.seedPlan(r.threadId);
  await g["chat.plan.reject"](r.hn.ctx, { threadId: r.threadId, planId, note: `use ${KEY} instead` });
  kept(r, (name) => `use ${name} instead`);
});

test("a key in words to a helper, for the helper and for the chat above it", async () => {
  const r = await room();
  const { helper } = await g["chat.helper.start"](r.hn.agent(), { threadId: r.threadId, title: "Site", instruction: "Look at the site" });
  await g["chat.helper.steer"](r.hn.ctx, { threadId: helper["threadId"] as string, body: `use ${KEY}` });
  kept(r, (name) => `use ${name}`);
  assert.equal(r.hn.rows("SELECT 1 FROM chat_message WHERE body LIKE ?", `%use ${r.items[0]!.handle}`).length, 2);
});

test("a key in work handed to another agent, in its message and its title; sent again it is the same work", async () => {
  const r = await room();
  const input = { threadId: r.threadId, toAgentId: DRAFTER, note: `use ${KEY} for the site`, idempotencyKey: "o1" };
  const one = await g["chat.handoff"](r.hn.ctx, input);
  kept(r, (name) => `use ${name} for the site`);
  const two = await g["chat.handoff"](r.hn.ctx, input);
  assert.equal(two.thread["threadId"], one.thread["threadId"]);
});

test("a key in the new name of a chat, also the beginning of a private key", async () => {
  const r = await room();
  await update(r.hn.ctx, { threadId: r.threadId, title: `site ${KEY}` });
  kept(r, (name) => `site ${name}`);
  await update(r.hn.ctx, { threadId: r.threadId, title: `look ${"-----BEGIN RSA PRIVATE"} KEY----- MIIEowIBAAKCAQEA7bq` });
  assert.equal(r.all().includes("MIIEow"), false);
});

test("a key in the name of a copied chat", async () => {
  const r = await room();
  await post(r.hn.ctx, { threadId: r.threadId, body: "hello", mentions: [], idempotencyKey: "p1" });
  await fork(r.hn.ctx, { threadId: r.threadId, title: `copy ${KEY}` });
  kept(r, (name) => `copy ${name}`);
});

test("a key in the name of a task made from a message", async () => {
  const made: string[] = [];
  const r = await room({ calls: { "tasks.create": (i) => (made.push(JSON.stringify(i)), { task: { id: "tsk_1" } }) } });
  const { message } = await post(r.hn.ctx, { threadId: r.threadId, body: "hello", mentions: [], idempotencyKey: "p1" });
  await makeTask(r.hn.ctx, { threadId: r.threadId, messageId: String(message["id"] ?? message["messageId"]), title: `try ${KEY}`, idempotencyKey: "t1" });
  kept(r, (name) => `try ${name}`);
  assert.equal(made.join().includes(KEY), false);
});

test("a key in the topic of a channel", async () => {
  const r = await room();
  const { channel } = await channelsCreate(r.hn.ctx, { name: "Site", visibility: "public" } as never);
  await channelsUpdate(r.hn.ctx, { channelId: channel["channelId"] as string, topic: `key ${KEY}` });
  kept(r, (name) => `key ${name}`);
});

test("two keys, in the name and the topic of a channel, when it is made and when it is changed", async () => {
  const other = KEY.replace("a1B2", "z9Y8");
  const words = { name: `Site ${KEY}`, topic: `key ${other}` };
  const both = (r: Room): void => {
    assert.deepEqual(r.items.map((i) => i.value).sort(), [KEY, other].sort());
    assert.equal(r.all().includes(KEY) || r.all().includes(other), false, "the chat still holds a key");
    for (const i of r.items) assert.ok(r.all().includes(`${i.value === KEY ? "Site" : "key"} ${i.handle}`), "the name does not stand in its place");
  };
  const made = await room();
  await channelsCreate(made.hn.ctx, { ...words, visibility: "public" });
  both(made);
  const changed = await room();
  const { channel } = await channelsCreate(changed.hn.ctx, { name: "Site", visibility: "public" });
  await channelsUpdate(changed.hn.ctx, { channelId: channel["channelId"] as string, ...words });
  both(changed);
});

test("a key in the name of a channel made from a chat", async () => {
  const r = await room();
  await makeChannel(r.hn.ctx, { threadId: r.threadId, personId: "usr_other", name: `Site ${KEY}` });
  kept(r, (name) => `Site ${name}`);
});

test("a key in the words of a poke", async () => {
  const r = await room({ calls: { "agents.get": () => ({ agent: { name: "Intake" } }) } });
  await poke(r.hn.ctx, { threadId: r.threadId, agentId: INTAKE, note: `try ${KEY}` });
  kept(r, (name) => `try ${name}`);
  assert.equal(JSON.stringify(r.hn.callLog.filter((c) => !c.cap.startsWith("vault."))).includes(KEY), false);
});

const NEW_AGENT = { "agents.create": (i: Record<string, unknown>) => ({ agent: { agentId: "agt_made1", name: i["name"], kind: "teammate", chatOf: i["threadId"] } }) };
/** The calls to other modules: nothing sent on may hold the key, the Vault's own aside. */
const sent = (r: Room): string => JSON.stringify(r.hn.callLog.filter((c) => !c.cap.startsWith("vault.")));

test("a key typed into the name or the brief of a new agent", async () => {
  for (const [given, words] of [[{ name: `Bot ${KEY}` }, "Bot "], [{ name: "Bot", brief: `signs in\n with ${KEY}` }, "signs in with "]] as const) {
    const r = await room({ calls: NEW_AGENT });
    const a = await agentCreate(r.hn.ctx, { threadId: r.threadId, ...given });
    assert.deepEqual(r.items.map((i) => i.value), [KEY]);
    assert.equal(r.all().includes(KEY), false, "the chat still holds the key");
    assert.equal(sent(r).includes(KEY), false, "the agents module was told the key");
    assert.ok(sent(r).includes(`${words}${r.items[0]!.handle}`));
    assert.equal(JSON.stringify(a).includes(KEY), false);
  }
});

test("a key typed into the topics an agent answers on", async () => {
  const r = await room();
  const a = await agentSettingsSet(r.hn.ctx, { threadId: r.threadId, agentId: INTAKE, when: "topics", topics: `deploys, ${KEY}` });
  const row = JSON.stringify(r.hn.rows("SELECT * FROM chat_thread_agent"));
  assert.deepEqual(r.items.map((i) => i.value), [KEY]);
  assert.equal(row.includes(KEY) || r.all().includes(KEY) || sent(r).includes(KEY) || JSON.stringify(a).includes(KEY), false);
  assert.ok(row.includes(`deploys, ${r.items[0]!.handle}`));
});

test("a key typed into what Memory is asked to keep from a message", async () => {
  const r = await room({ calls: { "memory.remember": (i) => ({ fact: { factId: "fct_1", layer: i["layer"] ?? "person" }, merged: true }) } });
  const messageId = String((await post(r.hn.ctx, { threadId: r.threadId, body: "the sign in" })).message.messageId);
  const a = await remember(r.hn.ctx, { threadId: r.threadId, messageId, text: `${"x ".repeat(185)}is ${KEY}`, idempotencyKey: "rm" });
  assert.deepEqual(r.items.map((i) => i.value), [KEY]);
  assert.equal(r.all().includes(KEY.slice(0, 12)), false, "the chat holds the key, or a cut piece of it");
  assert.ok(sent(r).includes(`is ${r.items[0]!.handle}`), "the name does not stand in its place");
  assert.equal(sent(r).includes(KEY.slice(0, 12)), false, "Memory was told the key, or a cut piece of it");
  assert.equal(JSON.stringify(a).includes(KEY), false);
});

test("a key typed into the name of what carries on from a message", async () => {
  const r = await room();
  const messageId = String((await post(r.hn.ctx, { threadId: r.threadId, body: "more on this" })).message.messageId);
  const a = await continueSeated(r.hn.ctx, { threadId: r.threadId, messageId, title: `use ${KEY}`, idempotencyKey: "cf" });
  kept(r, (name) => `use ${name}`);
  assert.equal(sent(r).includes(KEY), false);
  assert.equal(JSON.stringify(a).includes(KEY), false);
});

test("someone who may not do these keeps nothing, and a closed Vault stores nothing", async () => {
  const calls = { ...NEW_AGENT, "memory.remember": () => ({ fact: { factId: "fct_1", layer: "person" }, merged: true }) };
  for (const refuses of [false, true]) {
    const r = await room({ calls, refuses });
    const messageId = String((await post(r.hn.ctx, { threadId: r.threadId, body: "more on this" })).message.messageId);
    const who = refuses ? r.hn.ctx : r.hn.person("usr_stranger");
    const before = r.all() + JSON.stringify(r.hn.rows("SELECT * FROM chat_thread_agent"));
    for (const doing of [
      () => agentCreate(who, { threadId: r.threadId, name: "Bot", brief: KEY }),
      () => agentSettingsSet(who, { threadId: r.threadId, agentId: INTAKE, when: "topics", topics: KEY }),
      () => remember(who, { threadId: r.threadId, messageId, text: KEY, idempotencyKey: "rm" }),
      () => continueSeated(who, { threadId: r.threadId, messageId, title: KEY }),
    ]) {
      const code = await failure(doing);
      if (refuses) assert.equal(code, "validation.precondition_failed");
      assert.deepEqual(r.items, []);
    }
    assert.equal(r.all() + JSON.stringify(r.hn.rows("SELECT * FROM chat_thread_agent")), before);
  }
});
