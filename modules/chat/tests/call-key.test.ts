// A caller that got no answer asks again with the same key: it gets the first answer, and nothing is made twice.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { g24dHandlers as g } from "../handlers/g24d.ts";
import { post } from "../handlers/post.ts";
import { start, startSeated } from "../handlers/thread.ts";
import { handlers, hostCalls } from "../impl.ts";
import { membersOf } from "../projections.ts";

const INTAKE = "agt_intake";
const REVIEWER = "agt_reviewer";
const count = (hn: Harness, table: string): number =>
  (hn.raw.all(`SELECT COUNT(*) AS n FROM ${table}`) as Array<{ n: number }>)[0]!.n;
const world = () =>
  harness({
    calls: { "settings.get": () => ({ row: { value: 20 } }), "access.agents_can_call.get": () => ({ on: true }) },
  });
const chat = async (hn: Harness): Promise<string> =>
  String((await start(hn.ctx, { kind: "chat", agentIds: [INTAKE] })).thread["threadId"]);

test("work handed over twice with one key opens one chat, and both callers hear of the same one", async () => {
  const hn = world();
  const input = { threadId: await chat(hn), toAgentId: REVIEWER, note: "Review the draft.", idempotencyKey: "k1" };
  const one = await g["chat.handoff"](hn.agent(INTAKE), input);
  const before = [count(hn, "chat_thread"), count(hn, "chat_message")];
  hn.clear();
  const two = await g["chat.handoff"](hn.agent(INTAKE), input);
  assert.equal(two.thread["threadId"], one.thread["threadId"]);
  assert.equal(two.depth, one.depth);
  assert.deepEqual([count(hn, "chat_thread"), count(hn, "chat_message")], before);
  assert.deepEqual(hn.names(), [], "nothing is announced again");
});

test("work handed over for others that stopped half way is finished in the same chat when nobody else is left", async () => {
  const hn = world();
  const input = { threadId: await chat(hn), toAgentId: REVIEWER, note: "Review the draft.", idempotencyKey: "k1" };
  // the thread as the first try leaves it: made by the call the handover makes for itself, nothing said in it yet
  const inner = { ...hn.agent(INTAKE), callerModule: "chat", callerCap: "chat.handoff" } as Harness["ctx"];
  const half = await g["chat.handoff"](inner, { ...input, idempotencyKey: "k1:thread" });
  const before = [count(hn, "chat_thread"), count(hn, "chat_message")];
  const made = await g["chat.handoff"](hn.agent(INTAKE), input);
  assert.equal(made.thread["threadId"], half.thread["threadId"]);
  assert.deepEqual([count(hn, "chat_thread"), count(hn, "chat_message")], [before[0], before[1]! + 1], "no second chat, and the job is in it");
});

test("two calls with one key at the same moment open one chat", async () => {
  const hn = world();
  const input = { threadId: await chat(hn), toAgentId: REVIEWER, note: "Review the draft.", idempotencyKey: "k1" };
  const [a, b] = await Promise.all([
    g["chat.handoff"](hn.agent(INTAKE), input),
    g["chat.handoff"](hn.agent(INTAKE), input),
  ]);
  assert.equal(a.thread["threadId"], b.thread["threadId"]);
  assert.equal(count(hn, "chat_thread"), 2);
});

test("two starts with one key at the same moment open one chat with its first message once", async () => {
  const hn = world();
  const input = { kind: "chat" as const, agentIds: [INTAKE], first: "Hello", idempotencyKey: "k1" };
  const [a, b] = await Promise.all([start(hn.ctx, input), start(hn.ctx, input)]);
  assert.equal(a.thread["threadId"], b.thread["threadId"]);
  assert.deepEqual([count(hn, "chat_thread"), count(hn, "chat_message")], [1, 1]);
});

test("one key with other words is refused, and without a key each call is its own", async () => {
  const hn = world();
  const input = { threadId: await chat(hn), toAgentId: REVIEWER, note: "Review the draft.", idempotencyKey: "k1" };
  await g["chat.handoff"](hn.agent(INTAKE), input);
  await assert.rejects(
    async () => g["chat.handoff"](hn.agent(INTAKE), { ...input, note: "Something else." }),
    (e: unknown) => (e as { error?: { code?: string } }).error?.code === "validation.precondition_failed",
  );
  const { idempotencyKey: _k, ...plain } = input;
  const a = await g["chat.handoff"](hn.agent(INTAKE), plain);
  const b = await g["chat.handoff"](hn.agent(INTAKE), plain);
  assert.notEqual(a.thread["threadId"], b.thread["threadId"]);
});

test("a key belongs to who used it: another person with the same key gets their own chat", async () => {
  const hn = world();
  const input = { kind: "chat" as const, agentIds: [INTAKE], first: "Hello", idempotencyKey: "k1" };
  const a = await start(hn.ctx, input);
  const b = await start(hn.person("usr_maya"), input);
  assert.notEqual(a.thread["threadId"], b.thread["threadId"]);
});

test("a chat started twice with one key is one chat with its first message once", async () => {
  const hn = world();
  const input = { kind: "chat" as const, agentIds: [INTAKE], first: "Hello", idempotencyKey: "k1" };
  const a = await start(hn.ctx, input);
  const b = await start(hn.ctx, input);
  assert.equal(b.thread["threadId"], a.thread["threadId"]);
  assert.deepEqual([count(hn, "chat_thread"), count(hn, "chat_message")], [1, 1]);
});

test("the first words of a direct message that already exists are said once", async () => {
  const hn = world();
  await start(hn.ctx, { kind: "chat", agentIds: [], personId: "usr_maya" });
  const input = { kind: "chat" as const, agentIds: [], personId: "usr_maya", first: "Hi", idempotencyKey: "k1" };
  await start(hn.ctx, input);
  await start(hn.ctx, input);
  assert.equal(count(hn, "chat_message"), 1);
});

test("a message posted twice with one key is in the chat once, and so is its copy in the chat above", async () => {
  const hn = world();
  const threadId = await chat(hn);
  const input = { threadId, body: "All done", idempotencyKey: "k1" };
  const a = await post(hn.ctx, input);
  const b = await post(hn.ctx, input);
  assert.equal(b.message["messageId"], a.message["messageId"]);
  assert.equal(count(hn, "chat_message"), 1);

  const under = String(
    (await g["chat.handoff"](hn.ctx, { threadId, toAgentId: REVIEWER, note: "Look" })).thread["threadId"],
  );
  const had = count(hn, "chat_message");
  const both = { threadId: under, body: "Settled", alsoToChat: true, idempotencyKey: "k2" };
  await post(hn.ctx, both);
  await post(hn.ctx, both);
  assert.equal(count(hn, "chat_message"), had + 2, "the message and its copy, once each");
});

test("a project chat for chosen people, asked again after it stopped half way, is one chat with everybody in it and its first message once", async () => {
  const people = ["usr_maya", "usr_leo"];
  let stop = true;
  const hn: Harness = harness({
    calls: {
      "projects.get": () => ({ project: { projectId: "prj_a", recordId: "rec_a" } }),
      "projects.members.list": () => ({ members: people.map((principal) => ({ principal, kind: "person" })) }),
      "threads.members.add": (i) => {
        if (stop && i["personId"] === "usr_leo") throw new Error("the server went away");
        return (handlers["threads.members.add"] as (c: unknown, i: unknown) => unknown)(hn.ctx, i);
      },
    },
  });
  const input = {
    kind: "chat" as const,
    projectId: "prj_a",
    reach: "people" as const,
    agentIds: [INTAKE],
    people,
    first: "Hello",
    idempotencyKey: "k1",
  };
  await assert.rejects(() => startSeated(hn.ctx, input), /went away/);
  stop = false;
  const a = await startSeated(hn.ctx, input);
  const said = count(hn, "chat_message");
  const b = await startSeated(hn.ctx, input);
  assert.equal(b.thread["threadId"], a.thread["threadId"]);
  assert.deepEqual([count(hn, "chat_thread"), count(hn, "chat_message")], [1, said], "nothing is made or said again");
  assert.equal(hn.rows("SELECT id FROM chat_message WHERE body = ?", "Hello").length, 1);
  for (const p of people) assert.ok(membersOf(hn.ctx.db, String(a.thread["threadId"])).includes(p), `${p} is in it`);
});

test("a task being made gets its chat, though the door does not know the task yet; asked again, only who may see the task gets it", async () => {
  const hn = world();
  let says: { effect: "allow" | "deny"; reason: string } = { effect: "deny", reason: "not_found" };
  const ctx = { ...hn.ctx, authorize: () => says } as unknown as typeof hn.ctx;
  const input = { kind: "chat" as const, agentIds: [INTAKE], scopeType: "task", scopeId: "tsk_new", idempotencyKey: "k1" };
  const made = await start(ctx, input);
  assert.equal(count(hn, "chat_thread"), 1);
  says = { effect: "allow", reason: "grant" };
  assert.equal((await start(ctx, input)).thread["threadId"], made.thread["threadId"]);
  says = { effect: "deny", reason: "no_grant" };
  await assert.rejects(async () => start(ctx, input), "a closed task keeps its chat");
});

test("a message sent by a button or an answer on a card is told from a typed one, and only for the person who sent it", async () => {
  const hn = world();
  const threadId = await chat(hn);
  const say = async (idempotencyKey?: string): Promise<string> =>
    String((await post(hn.ctx, { threadId, body: "yes", ...(idempotencyKey ? { idempotencyKey } : {}) })).message["messageId"]);
  const pressed = (ctx: Harness["ctx"], messageId: string): boolean => hostCalls["chat.pressed"](ctx, { messageId }).pressed;
  const [button, card, typed, bare] = [await say("pick_1"), await say("answer_blk_1"), await say("k1"), await say()];
  assert.deepEqual([button, card, typed, bare].map((id) => pressed(hn.ctx, id)), [true, true, false, false]);
  const other = { ...hn.ctx, principal: { ...hn.ctx.principal, id: "usr_else" } } as Harness["ctx"];
  assert.equal(pressed(other, button), false);
});
