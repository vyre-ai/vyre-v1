// "Say this to my Assistant" is one question to the server (DESIGN-FAST-CHAT-2026-12-25.md, A2), and it never loses or doubles a message.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { insertMessage } from "../projections.ts";
import {
  DANA,
  DRAFTER,
  INTAKE,
  MAYA,
  assertEventsConform,
  contractErrors,
  failure,
  harness,
} from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
const ON = { accounts: [{ status: "ok" }] };
const world = (calls: Record<string, (i: Loose) => unknown> = {}) =>
  harness({
    real: ["chat.post", "threads.main"],
    calls: {
      "agents.assistant_of": (i) => ({ agentId: i["personId"] === DANA ? INTAKE : DRAFTER }),
      "agents.get": (i) => ({ agent: { id: i["agentId"], name: i["agentId"] === INTAKE ? "Mira" : "Otto" } }),
      "engine.accounts.list": () => ON,
      "files.resolve": () => ({ file: null }),
      ...calls,
    },
  });
const say = (hn: Harness, body = "test", key = "k1", who = DANA) =>
  h["chat.to_assistant"]!(hn.person(who), { body, idempotencyKey: key });
const messages = (hn: Harness) =>
  hn.rows("SELECT thread, author, body FROM chat_message WHERE kind = 'text' ORDER BY rowid");

test("one question finds the Assistant and the main chat, saves the words there, and says where they are", async () => {
  const hn = world();
  const out = await say(hn);
  assert.deepEqual([out.sent, out.agentId, out.name, out.message.body], [true, INTAKE, "Mira", "test"]);
  assert.deepEqual(messages(hn), [{ thread: out.threadId, author: DANA, body: "test" }]);
  const opened = (await h["threads.main"]!(hn.person(DANA), { agentId: INTAKE, idempotencyKey: "m" })).thread.threadId;
  assert.equal(opened, out.threadId, "the same chat every other door opens");
  assert.equal(hn.named("message.received").length, 1, "the Assistant is woken once");
  assert.deepEqual(contractErrors("chat.to_assistant", "out", out), []);
  assert.deepEqual(assertEventsConform(hn), []);
});

test("asked twice with the same key: one message, and the same answer", async () => {
  const hn = world();
  const [a, b] = [await say(hn), await say(hn)];
  assert.deepEqual([b.threadId, b.message.messageId], [a.threadId, a.message.messageId]);
  assert.equal(messages(hn).length, 1);
  await say(hn, "test", "k2");
  assert.equal(messages(hn).length, 2, "the same words said again are a new message");
});

test("the server stops after the chat was chosen and before the message was saved: asked again, it goes to that same chat, once", async () => {
  let down = true;
  let assistant = INTAKE;
  const hn = world({ "agents.assistant_of": () => ({ agentId: assistant }) });
  const real = hn.ctx.call!;
  const cut = {
    ...hn.person(DANA),
    call: async (cap: string, i: unknown) => {
      if (cap === "chat.post" && down) throw new Error("stopped");
      return real.call(hn.person(DANA), cap, i);
    },
  } as Harness["ctx"];
  const ask = () => h["chat.to_assistant"]!(cut, { body: "test", idempotencyKey: "k1" });
  await assert.rejects(ask(), /stopped/);
  assert.equal(messages(hn).length, 0);
  const chosen = hn.rows("SELECT thread FROM chat_agent_main")[0]!["thread"];
  down = false;
  assistant = DRAFTER;
  assert.equal((await ask()).threadId, chosen, "not a second chat because something changed in between");
  await ask();
  assert.equal(messages(hn).length, 1);
});

test("no AI account that works: nothing is posted, and the chat to say it in is given back", async () => {
  const hn = world({ "engine.accounts.list": () => ({ accounts: [{ status: "expired" }] }) });
  const out = await say(hn);
  assert.deepEqual([out.sent, out.reason, out.name], [false, "no_account", "Mira"]);
  assert.ok(out.threadId);
  assert.equal(messages(hn).length, 0);
  assert.deepEqual(contractErrors("chat.to_assistant", "out", out), []);
});

test("an account is set up after that: the same words with the same key go out", async () => {
  let accounts: unknown[] = [];
  const hn = world({ "engine.accounts.list": () => ({ accounts }) });
  assert.equal((await say(hn)).sent, false);
  accounts = [{ status: "untested" }];
  assert.equal((await say(hn)).sent, true);
  assert.equal(messages(hn).length, 1);
});

test("the accounts cannot be read just now: the message is saved all the same", async () => {
  const hn = world({
    "engine.accounts.list": () => {
      throw new Error("busy");
    },
  });
  assert.equal((await say(hn)).sent, true);
  assert.equal(messages(hn).length, 1);
});

test("no Assistant: it says so, and makes no chat", async () => {
  const hn = world({ "agents.assistant_of": () => ({}) });
  const out = await say(hn);
  assert.deepEqual(out, { sent: false, reason: "no_assistant" });
  assert.equal(
    hn.callLog.some((c) => c.cap === "threads.main"),
    false,
  );
});

test("each person speaks to their own Assistant, and one person's key never finds another's message", async () => {
  const hn = world();
  const [a, b] = [await say(hn, "test", "k1", DANA), await say(hn, "test", "k1", MAYA)];
  assert.notEqual(a.threadId, b.threadId);
  assert.deepEqual([a.agentId, b.agentId], [INTAKE, DRAFTER]);
  assert.deepEqual(
    messages(hn).map((m) => m["author"]),
    [DANA, MAYA],
  );
});

test("an agent may not use it, also not for its person, and empty words are refused", async () => {
  const hn = world();
  const agent = await failure(() =>
    h["chat.to_assistant"]!(hn.agent(INTAKE, DANA), { body: "test", idempotencyKey: "k1" }),
  );
  assert.equal(agent, "validation.precondition_failed");
  const empty = await failure(() => say(hn, "  "));
  assert.equal(empty, "validation.bad_input");
  assert.equal(hn.callLog.length, 0, "nothing was asked for either of them");
});

test("the words go in through chat.post and the chat through threads.main, so the door judges both", async () => {
  const hn = world();
  await say(hn);
  const asked = hn.callLog.map((c) => c.cap);
  for (const cap of ["threads.main", "chat.post"]) assert.equal(asked.filter((c) => c === cap).length, 1, cap);
});

// ---- a typed yes and the card that waits in the chat ----

/** Dana's main chat, with calls as the host makes them: what an action asks for is one step deeper than what the person asked. `pressed` counts the card's approvals. */
async function withCard(o: { idle?: boolean; named?: string | null } = {}) {
  let pressed = 0;
  const held = {
    id: "tsk_held",
    state: "awaiting_approval",
    approver: { kind: "person", id: DANA },
    blocks: [{ type: "doc_excerpt", data: { cap: "chat.message_person", input: { to: MAYA, body: "Free Friday?" } } }],
  };
  const hn: Harness = world({
    "threads.get": (i) => h["threads.get"]!(hn.ctx, i),
    "tasks.get": () => ({ task: held }),
    "tasks.working_notes.set": () => ({}),
    // an agent that is not at work: a clean start asked for on Home takes
    ...(o.idle ? { "engine.turns.list": () => ({ turns: [] }) } : {}),
    "tasks.act": () => {
      pressed++;
      return {};
    },
  });
  const threadId = (await say(hn, "hello", "first")).threadId as string;
  if (o.named) hn.ctx.db.run("UPDATE chat_thread SET title = ? WHERE id = ?", o.named, threadId);
  const putCard = () =>
    insertMessage(hn.ctx, threadId, {
      author: INTAKE,
      kind: "agent",
      body: "",
      blocks: [
        {
          type: "link_card",
          v: 1,
          id: "blk_h",
          state: "done",
          data: { icon: "approval", lead: "Message", title: "Free Friday?", target: { type: "task", id: "tsk_held" } },
        },
      ],
    });
  putCard();
  const at = (depth: number, origin: string): Harness["ctx"] =>
    ({
      ...hn.person(DANA),
      depth,
      origin,
      call: (cap: string, input: unknown) => hn.ctx.call!.call(at(depth + 1, origin), cap, input),
    }) as unknown as Harness["ctx"];
  const yes = (key = "yes", origin = "user", more: Loose = {}) =>
    h["chat.to_assistant"]!(at(0, origin), { body: "yes, send it", idempotencyKey: key, ...more });
  const inChat = () => h["chat.post"]!(at(0, "user"), { threadId, body: "yes, send it", idempotencyKey: "in-chat" });
  return { yes, inChat, putCard, pressed: () => pressed };
}

test("a yes on Home presses no card, also when Home carries on the talk the card is in: Home does not show the card", async () => {
  // the agent is still at work, so there is no line and the card is in the talk that goes on
  for (const [what, origin, more] of [
    ["a plain yes", "user", {}],
    ["a yes with a file", "user", { attachments: ["fil_1"] }],
    ["typed while the device was away", "sync", {}],
  ] as const) {
    const w = await withCard();
    await w.yes(what, origin, more);
    assert.equal(w.pressed(), 0, what);
  }
});

test("a yes on Home presses no card of the older talk, which Home does not show; nor does the next yes in the new talk", async () => {
  // a talk that had a name keeps it on the line above the new one
  for (const named of [null, "Repairing the printer"]) {
    const w = await withCard({ idle: true, named });
    await w.yes("new", "user", { body: "New topic" });
    await w.yes();
    assert.equal(w.pressed(), 0, "a yes on Home presses no card");
    await w.inChat();
    assert.equal(w.pressed(), 0, "the card stands above the line");
  }
});

test("a card of the talk that is open is still pressed by a yes in the chat, with and without a line above it", async () => {
  const never = await withCard({ idle: true });
  await never.inChat();
  assert.equal(never.pressed(), 1, "a chat that was never cut");
  const cut = await withCard({ idle: true });
  await cut.yes("new", "user", { body: "New topic" });
  cut.putCard();
  await cut.inChat();
  assert.equal(cut.pressed(), 1, "the card came in the new talk");
});
