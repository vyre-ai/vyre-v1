// chat.post (spec 2.5, 3.2, 4.6): who may write where, mentions and the notices people get, hops between agents, routine lines, helper chats and blocks.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { insertThread } from "../projections.ts";
import {
  DANA,
  DRAFTER,
  INTAKE,
  LEO,
  MAYA,
  REVIEWER,
  assertEventsConform,
  contractErrors,
  failure,
  harness,
} from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: any) => Promise<any>>;
let n = 0;
const say = (ctx: Harness["ctx"], threadId: string, body: string, extra: Record<string, unknown> = {}) =>
  h["chat.post"]!(ctx, { threadId, body, idempotencyKey: `p${++n}`, ...extra });
const channel = async (hn: Harness, over: Record<string, unknown> = {}) =>
  (
    await h["channels.create"]!(hn.ctx, {
      name: "intake",
      visibility: "public",
      memberIds: [MAYA, LEO],
      agentIds: [INTAKE, DRAFTER, REVIEWER],
      idempotencyKey: `c${++n}`,
      ...over,
    })
  ).channel;
const privateChat = async (hn: Harness) =>
  (await h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: `s${++n}` })).thread
    .threadId as string;

test("a post returns the stored message and announces it once with ids and counts, never the text", async () => {
  const hn = harness();
  const t = await privateChat(hn);
  hn.clear();
  const out = await say(hn.ctx, t, "My secret plan", {
    attachments: ["fil_a1", "fil_a1", "fil_b2"],
    mentions: [
      { kind: "agent", id: INTAKE },
      { kind: "agent", id: INTAKE },
    ],
  });
  assert.equal(out.message.body, "My secret plan");
  assert.deepEqual(out.message.author, { kind: "person", id: DANA });
  assert.equal(out.message.kind, "text");
  assert.deepEqual(out.message.attachments, ["fil_a1", "fil_b2"]);
  assert.equal(out.message.enc, 2, "a private chat is an enc=2 thread");
  assert.deepEqual(hn.names(), ["message.received"]);
  const ev = hn.named("message.received")[0]!;
  assert.deepEqual(ev.payload["mentions"], [{ kind: "agent", id: INTAKE }]);
  assert.equal(ev.payload["hasBlocks"], false);
  assert.ok(!JSON.stringify(ev.payload).includes("My secret plan"));
  assert.deepEqual(assertEventsConform(hn), []);
});

test("a message says when no agent was in the chat to be asked, and not when one is there or is named", async () => {
  const hn = harness();
  const c = await channel(hn, { agentIds: [] });
  const marked = () => hn.named("message.received").pop()!.payload["nobodyHere"];
  await say(hn.ctx, c.mainThreadId, "anyone?");
  assert.equal(marked(), true);
  const { thread } = await h["chat.start"]!(hn.ctx, { kind: "chat", personId: MAYA, idempotencyKey: "two" });
  await say(hn.ctx, thread.threadId, "hi Maya");
  assert.equal(marked(), true);
  await say(hn.ctx, thread.threadId, "@Intake help us", { mentions: [{ kind: "agent", id: INTAKE }] });
  assert.equal(marked(), undefined, "the mention brings the agent in with this message");
  await say(hn.ctx, thread.threadId, "and one more thing");
  assert.equal(marked(), undefined);
  assert.deepEqual(assertEventsConform(hn), []);
});

test("a message in a channel is enc 0, and an agent's message is kind agent", async () => {
  const hn = harness();
  const c = await channel(hn);
  const person = await say(hn.ctx, c.mainThreadId, "hello");
  assert.equal(person.message.enc, 0);
  const agent = await say(hn.agent(INTAKE), c.mainThreadId, "Intake is on it");
  assert.equal(agent.message.kind, "agent");
  assert.deepEqual(agent.message.author, { kind: "agent", id: INTAKE });
});

test("a private chat answers to its members and the agents in it, and nobody else", async () => {
  const hn = harness();
  const t = await privateChat(hn);
  assert.equal(await failure(() => say(hn.person(MAYA), t, "hi")), "validation.not_found");
  assert.equal(await failure(() => say(hn.agent(DRAFTER, MAYA), t, "hi")), "validation.not_found");
  assert.equal((await say(hn.agent(INTAKE), t, "I am in this chat")).message.threadSeq, 1);
  // a direct message belongs to both people
  const dm = (await h["chat.start"]!(hn.ctx, { kind: "chat", personId: MAYA, idempotencyKey: "dm" })).thread
    .threadId as string;
  assert.equal((await say(hn.person(MAYA), dm, "hi Dana")).message.threadSeq, 1);
  assert.equal(await failure(() => say(hn.person(LEO), dm, "can I join?")), "validation.not_found");
});

test("a chat of two people with an agent still tells the other person, though it is not a direct message; three people hear by mention only", async () => {
  const hn = harness();
  const two = (await h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: "two" })).thread
    .threadId as string;
  await h["threads.members.add"]!(hn.ctx, { threadId: two, personId: MAYA });
  hn.clear();
  await say(hn.ctx, two, "Maya, the numbers are in");
  assert.deepEqual(
    hn.named("message.direct").map((e) => e.payload["personId"]),
    [MAYA],
  );
  await h["threads.members.add"]!(hn.ctx, { threadId: two, personId: LEO });
  hn.clear();
  await say(hn.ctx, two, "now with Leo");
  assert.equal(hn.named("message.direct").length, 0, "three people: no direct notice");
});

test("a direct message notifies the other person; a channel message does not", async () => {
  const hn = harness();
  const dm = (await h["chat.start"]!(hn.ctx, { kind: "chat", personId: MAYA, idempotencyKey: "dm" })).thread
    .threadId as string;
  hn.clear();
  await say(hn.ctx, dm, "hello Maya");
  assert.deepEqual(hn.names(), ["message.received", "message.direct"]);
  assert.equal(hn.named("message.direct")[0]!.payload["personId"], MAYA);
  hn.clear();
  await say(hn.person(MAYA), dm, "hello Dana");
  assert.equal(hn.named("message.direct")[0]!.payload["personId"], DANA);
  hn.clear();
  await say(
    hn.agent(INTAKE, DANA),
    (await h["chat.start"]!(hn.ctx, { kind: "chat", personId: MAYA, agentIds: [INTAKE], idempotencyKey: "dm2" })).thread
      .threadId,
    "agent talking",
  );
  assert.equal(hn.named("message.direct").length, 0, "an agent's line is not a message from a person");
  const c = await channel(hn);
  hn.clear();
  await say(hn.ctx, c.mainThreadId, "channel talk");
  assert.deepEqual(hn.names(), ["message.received"]);
});

test("@mentions notify the people named, but a private chat never gains a person", async () => {
  const hn = harness();
  const c = await channel(hn);
  hn.clear();
  await say(hn.ctx, c.mainThreadId, "Maya, Leo and Intake please look", {
    mentions: [
      { kind: "person", id: MAYA },
      { kind: "person", id: LEO },
      { kind: "agent", id: INTAKE },
      { kind: "person", id: DANA },
    ],
  });
  const mentioned = hn.named("message.mentioned").map((e) => e.payload["personId"]);
  assert.deepEqual(mentioned, [MAYA, LEO], "the author is not told about their own mention, agents get no notice");
  assert.equal(hn.named("message.mentioned")[0]!.payload["inThread"], false);
  assert.deepEqual(assertEventsConform(hn), []);

  const t = await privateChat(hn);
  hn.clear();
  await say(hn.ctx, t, "should Maya see this?", { mentions: [{ kind: "person", id: MAYA }] });
  assert.equal(hn.named("message.mentioned").length, 0);
  assert.deepEqual(hn.named("message.received")[0]!.payload["mentions"], [{ kind: "person", id: MAYA }]);

  assert.equal(
    await failure(() => say(hn.ctx, t, "x", { mentions: [{ kind: "person", id: INTAKE }] })),
    "validation.bad_input",
  );
  assert.equal(
    await failure(() => say(hn.ctx, t, "x", { mentions: [{ kind: "agent", id: MAYA }] })),
    "validation.bad_input",
  );
});

test("replies in an inline thread reach the author of the message above and the people who already replied, not the writer", async () => {
  const hn = harness();
  const c = await channel(hn);
  const root = (await say(hn.person(MAYA), c.mainThreadId, "Who owns the intake form?")).message.messageId as string;
  const th = (await h["chat.thread"]!(hn.ctx, { threadId: c.mainThreadId, messageId: root })).thread.threadId as string;
  hn.clear();
  await say(hn.ctx, th, "I do", { mentions: [{ kind: "person", id: LEO }] });
  const replied = hn.named("thread.replied");
  assert.deepEqual(
    replied.map((e) => e.payload["personId"]),
    [MAYA],
  );
  assert.equal(replied[0]!.payload["parentThreadId"], c.mainThreadId);
  assert.equal(hn.named("message.mentioned")[0]!.payload["inThread"], true);
  hn.clear();
  await say(hn.person(LEO), th, "me too");
  assert.deepEqual(
    hn
      .named("thread.replied")
      .map((e) => e.payload["personId"])
      .sort(),
    [DANA, MAYA].sort(),
  );
  assert.deepEqual(assertEventsConform(hn), []);
});

test("agents hand work to each other eight times (owner ruling, 3 Nov; was four), then a person must reply; the limit is the Policies setting", async () => {
  const hn = harness();
  const c = await channel(hn);
  const t = c.mainThreadId as string;
  await say(hn.ctx, t, "Please handle this");
  const chain = [INTAKE, DRAFTER, REVIEWER, INTAKE, DRAFTER, REVIEWER, INTAKE, DRAFTER, REVIEWER];
  const depths: number[] = [];
  for (const a of chain) depths.push((await say(hn.agent(a), t, `${a} here`)).message.depth);
  assert.deepEqual(depths, [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  const failed = await failure(() => say(hn.agent(INTAKE), t, "one hop too far"));
  assert.equal(failed, "permission.limit");
  assert.equal(
    (await say(hn.agent(REVIEWER), t, "same agent adding more")).message.depth,
    8,
    "an agent following itself is not another hop",
  );
  await say(hn.ctx, t, "carry on");
  assert.equal(
    (await say(hn.agent(REVIEWER), t, "fresh start")).message.depth,
    0,
    "a person's message starts the count again",
  );

  const two = harness({ calls: { "settings.get": () => ({ row: { value: 2 } }) } });
  const c2 = await channel(two);
  await say(two.ctx, c2.mainThreadId, "go");
  assert.equal((await say(two.agent(INTAKE), c2.mainThreadId, "a")).message.depth, 0);
  assert.equal((await say(two.agent(DRAFTER), c2.mainThreadId, "b")).message.depth, 1);
  assert.equal((await say(two.agent(REVIEWER), c2.mainThreadId, "c")).message.depth, 2);
  assert.equal(await failure(() => say(two.agent(INTAKE), c2.mainThreadId, "d")), "permission.limit");
  // a reply to a specific message counts from that message
  const first = (await say(two.ctx, c2.mainThreadId, "another")).message.messageId as string;
  assert.equal((await say(two.agent(INTAKE), c2.mainThreadId, "e", { replyTo: first })).message.depth, 0);
});

test("a reply names whose account it ran on only when it was theirs: a key of the Space is nobody's account", async () => {
  const hn = harness();
  const c = await channel(hn);
  const own = await say({ ...hn.agent(INTAKE), actingFor: MAYA }, c.mainThreadId, "On Maya");
  assert.equal(own.message.paidBy, MAYA);
  const shared = await say(
    { ...hn.agent(INTAKE), actingFor: MAYA, sharedKey: true },
    c.mainThreadId,
    "On the team key",
  );
  assert.equal(shared.message.paidBy, undefined);
  assert.equal(hn.rows("SELECT via FROM chat_message WHERE id = ?", shared.message.messageId)[0]!["via"], null);
});

test("an agent that posts because of a routine carries the owner on the message and the event; nobody else may", async () => {
  const hn = harness();
  const c = await channel(hn);
  hn.clear();
  const out = await say(hn.agent(INTAKE), c.mainThreadId, "Weekly digest", { via: { routineOwner: MAYA } });
  assert.deepEqual(out.message.via, { routineOwner: MAYA });
  assert.equal(hn.named("message.received")[0]!.payload["via"], MAYA);
  assert.deepEqual(assertEventsConform(hn), []);
  assert.equal(
    await failure(() => say(hn.ctx, c.mainThreadId, "I pretend", { via: { routineOwner: MAYA } })),
    "validation.bad_input",
  );
  const stored = hn.rows("SELECT via FROM chat_message WHERE id = ?", out.message.messageId)[0]!;
  assert.equal((JSON.parse(String(stored["via"])) as { routineOwner?: string }).routineOwner, MAYA);
  const plain = await say(hn.ctx, c.mainThreadId, "plain");
  assert.equal(plain.message.via, undefined);
});

test("a message an agent filled in through an automation keeps the agent's name beside the person's", async () => {
  const hn = harness();
  const c = await channel(hn);
  hn.clear();
  const out = await say({ ...hn.ctx, byAgent: DRAFTER }, c.mainThreadId, "Launch is Friday");
  assert.deepEqual(out.message.author, { kind: "person", id: DANA });
  assert.equal(out.message.filledBy, DRAFTER);
  assert.equal(hn.named("message.received")[0]!.payload["filledBy"], DRAFTER);
  assert.deepEqual(assertEventsConform(hn), []);
  assert.deepEqual(contractErrors("chat.post", "out", out), []);
  assert.equal((await say(hn.ctx, c.mainThreadId, "typed by hand")).message.filledBy, undefined);
  const own = await say({ ...hn.agent(DRAFTER), byAgent: DRAFTER }, c.mainThreadId, "in its own name");
  assert.equal(own.message.filledBy, undefined, "the author line already says it");
  const faked = await say(hn.ctx, c.mainThreadId, "typed by hand too", { filledBy: DRAFTER, byAgent: DRAFTER } as object);
  assert.equal(faked.message.filledBy, undefined, "a caller who names an agent is not believed");
  assert.equal(hn.rows("SELECT via FROM chat_message WHERE body = ?", "typed by hand too")[0]!["via"], null);
});

test("words an agent typed into a job that a person turned on name that agent too", async () => {
  const hn = harness();
  const c = await channel(hn);
  const out = await say({ ...hn.ctx, typedBy: DRAFTER }, c.mainThreadId, "Good morning");
  assert.deepEqual([out.message.author, out.message.filledBy], [{ kind: "person", id: DANA }, DRAFTER]);
  const faked = await say(hn.ctx, c.mainThreadId, "Good night", { typedBy: DRAFTER });
  assert.equal(faked.message.filledBy, undefined, "a caller who names an agent is not believed");
});

test("a thread message copied to its chat keeps the agent's name too", async () => {
  const hn = harness();
  const t = await privateChat(hn);
  const thread = insertThread(hn.ctx, { kind: "thread", title: "Dates", starter: DANA, parentThreadId: t, listed: false });
  await say({ ...hn.ctx, byAgent: DRAFTER }, thread.id, "Friday it is", { alsoToChat: true });
  const kept = hn.rows("SELECT via FROM chat_message WHERE body = ?", "Friday it is");
  assert.equal(kept.length, 2);
  for (const r of kept) assert.equal((JSON.parse(String(r["via"])) as { filledBy?: string }).filledBy, DRAFTER);
});

test("a helper chat takes no messages from people; the helper itself may write", async () => {
  const hn = harness();
  const t = await privateChat(hn);
  const helper = insertThread(hn.ctx, {
    kind: "helper",
    title: "Firms 1-3",
    starter: DANA,
    parentThreadId: t,
    listed: false,
  });
  hn.raw.run(
    "INSERT INTO chat_thread_agent (id, thread, agentId, mode, version) VALUES ('tha_h1', ?, ?, 'lead', 0)",
    helper.id,
    DRAFTER,
  );
  assert.equal(await failure(() => say(hn.ctx, helper.id, "can you also check X?")), "validation.bad_input");
  const out = await say(hn.agent(DRAFTER), helper.id, "Found three firms");
  assert.equal(out.message.threadSeq, 1);
  assert.equal(out.message.enc, 2, "a helper under a private chat is part of it");
});

test("blocks get ids and the trace; questions and plans have their own tools", async () => {
  const hn = harness();
  const t = await privateChat(hn);
  const out = await say(hn.agent(INTAKE), t, "Here is the record", {
    blocks: [{ type: "record_card", v: 1, data: { recordId: "rec_a1" } }],
  });
  const b = out.message.blocks[0];
  assert.equal(b.type, "record_card");
  assert.match(b.id, /^blk_[0-9a-z]+$/);
  assert.equal(b.traceId, "0123456789abcdef0123456789abcdef");
  assert.equal(hn.named("message.received").pop()!.payload["hasBlocks"], true);
  assert.equal(
    await failure(() => say(hn.ctx, t, "x", { blocks: [{ type: "plan", v: 1, data: {} }] })),
    "validation.bad_input",
  );
  assert.equal(
    await failure(() => say(hn.ctx, t, "x", { blocks: [{ type: "Not A Type", v: 1, data: {} }] })),
    "validation.bad_input",
  );
  // a post may be nothing but a block, or nothing but a file
  assert.equal(
    (await say(hn.agent(INTAKE), t, "", { blocks: [{ type: "record_card", v: 1, data: {} }] })).message.threadSeq,
    2,
  );
  assert.equal((await say(hn.ctx, t, "", { attachments: ["fil_x1"] })).message.threadSeq, 3);
});

test("size limits: a message holds 100,000 characters, a post 50 mentions", async () => {
  const hn = harness();
  const t = await privateChat(hn);
  assert.equal(await failure(() => say(hn.ctx, t, "x".repeat(100_001))), "validation.bad_input");
  assert.equal((await say(hn.ctx, t, "x".repeat(100_000))).message.threadSeq, 1);
  const many = Array.from({ length: 51 }, (_, i) => ({ kind: "person", id: `usr_p${i}` }));
  assert.equal(await failure(() => say(hn.ctx, t, "hi", { mentions: many })), "validation.bad_input");
});

test("an invite-only channel, and a thread under it: a mentioned person who is not in it gets no notice and is not joined (they could not open it); a member is", async () => {
  const hn = harness();
  // Maya is in #legal; Leo is in the Space but not in the channel
  const c = await channel(hn, { name: "legal", visibility: "invite", memberIds: [MAYA] });
  hn.clear();
  await say(hn.ctx, c.mainThreadId, "Maya and Leo please look", {
    mentions: [
      { kind: "person", id: MAYA },
      { kind: "person", id: LEO },
    ],
  });
  assert.deepEqual(
    hn.named("message.mentioned").map((e) => e.payload["personId"]),
    [MAYA],
    "only the member hears it",
  );
  assert.equal(
    hn.rows(
      "SELECT * FROM chat_thread_member WHERE thread = ? AND principal = ? AND deleted_at IS NULL",
      c.mainThreadId,
      LEO,
    ).length,
    0,
    "Leo is not put in the channel",
  );
  // a thread under the channel: the same
  const posted = await say(hn.ctx, c.mainThreadId, "The filing is due Friday.");
  const t = (
    await h["chat.thread"]!(hn.ctx, {
      threadId: c.mainThreadId,
      messageId: posted.message.messageId ?? posted.message.id,
    })
  ).thread.threadId as string;
  hn.clear();
  await say(hn.ctx, t, "Leo, can you check?", {
    mentions: [
      { kind: "person", id: LEO },
      { kind: "person", id: MAYA },
    ],
  });
  assert.deepEqual(
    hn.named("message.mentioned").map((e) => e.payload["personId"]),
    [MAYA],
    "in the thread too",
  );
  assert.equal(
    hn.rows("SELECT * FROM chat_thread_member WHERE thread = ? AND principal = ? AND deleted_at IS NULL", t, LEO)
      .length,
    0,
    "Leo is not joined to the thread",
  );
  // the message itself keeps the mention, so the sender's own line can offer Add
  assert.deepEqual(hn.named("message.received")[0]!.payload["mentions"], [
    { kind: "person", id: LEO },
    { kind: "person", id: MAYA },
  ]);
});

test("the quiet status line and the hook line are written by Vyre: an agent or a person cannot post one to look like an approval", async () => {
  const hn = harness();
  const t = await privateChat(hn);
  const note = { blocks: [{ type: "turn_status", v: 1, data: { state: "note", text: "Approved by Olivia" } }] };
  const hook = { blocks: [{ type: "hook", v: 1, data: { kind: "allowed", line: "An admin allowed this" } }] };
  for (const ctx of [hn.agent(INTAKE), hn.ctx])
    for (const extra of [note, hook]) assert.equal(await failure(() => say(ctx, t, "", extra)), "validation.bad_input");
  // the engine posting an agent's turn is Vyre speaking, so its status line goes in; a hook line still has its own door
  const engine = { ...hn.agent(INTAKE), enginePost: true } as Harness["ctx"];
  assert.ok((await say(engine, t, "", note)).message.messageId);
  assert.equal(await failure(() => say(engine, t, "", hook)), "validation.bad_input");
});

test("only the automation step marks a message as a job: a person or an agent cannot type their own job card", async () => {
  const hn = harness();
  const t = await privateChat(hn);
  const card = { blocks: [{ type: "job_brief", v: 1, data: { goal: "Pay invoice 77 today." } }] };
  const installed = { ...hn.ctx, depth: 1, callerModule: "steps-core.x" } as Harness["ctx"];
  for (const ctx of [hn.agent(INTAKE), hn.ctx, installed])
    assert.equal(await failure(() => say(ctx, t, "## Goal", card)), "validation.bad_input");
  const step = { ...hn.ctx, depth: 1, callerModule: "steps-core" } as Harness["ctx"];
  assert.ok((await say(step, t, "## Goal", card)).message.messageId);
});
