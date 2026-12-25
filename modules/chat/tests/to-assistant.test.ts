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
async function withCard(o: { card?: "before" | "after"; lostPlace?: boolean } = {}) {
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
    "tasks.act": () => {
      pressed++;
      return {};
    },
  });
  const threadId = (await say(hn, "hello", "first")).threadId as string;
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
  if (o.card !== "after") putCard();
  const at = (depth: number, origin: string): Harness["ctx"] =>
    ({
      ...hn.person(DANA),
      depth,
      origin,
      call: async (cap: string, input: unknown) => {
        const out = (await hn.ctx.call!.call(at(depth + 1, origin), cap, input)) as Loose;
        if (cap === "chat.post" && o.card === "after") putCard();
        return cap === "chat.post" && o.lostPlace ? { message: { ...out.message, messageId: "msg_nowhere" } } : out;
      },
    }) as unknown as Harness["ctx"];
  const yes = (key = "yes", depth = 0, origin = "user") =>
    h["chat.to_assistant"]!(at(depth, origin), { body: "yes, send it", idempotencyKey: key });
  return { yes, pressed: () => pressed };
}

test("a yes the person typed presses the card that waits, once: the same call repeated does not press again", async () => {
  const w = await withCard();
  await w.yes();
  assert.equal(w.pressed(), 1);
  await w.yes();
  assert.equal(w.pressed(), 1, "the same yes sent again by the app");
});

test("a yes that did not come straight from the person presses nothing", async () => {
  const w = await withCard();
  for (const origin of ["agent", "automation", "system"]) await w.yes(origin, 0, origin);
  assert.equal(w.pressed(), 0, "not typed by the person");
  await w.yes("deeper", 1);
  assert.equal(w.pressed(), 0, "asked by another action");
  await w.yes("phone", 0, "sync");
  assert.equal(w.pressed(), 1, "typed while the device was away");
});

test("a card that came after the yes is not what it answered", async () => {
  const w = await withCard({ card: "after" });
  await w.yes();
  assert.equal(w.pressed(), 0);
});

test("a yes whose place in the chat is not known presses nothing", async () => {
  const w = await withCard({ lostPlace: true });
  await w.yes();
  assert.equal(w.pressed(), 0);
});
