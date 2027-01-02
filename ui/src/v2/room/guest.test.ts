// A guest in a chat: only what they may do is on the screen, the message box follows what the server says they may do, and a chat they are taken out of closes while they look at it.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { keepIn } from "../outbox.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import type { SurfaceCtx } from "../surface.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import { findAll, hasCls, textOf } from "./vnode.ts";
import { settle } from "./test-boot.ts";

const NOW = 1797498000000;
const block = (id: string, data: Record<string, unknown>) => ({
  type: "turn_status",
  v: 1,
  id,
  traceId: "t",
  state: data["state"],
  data,
});
const row = (n: number, more: Record<string, unknown>) => ({
  messageId: "m" + n,
  threadSeq: n,
  author: { kind: "agent", id: "agt_a" },
  kind: "agent",
  body: "",
  blocks: [],
  createdAt: NOW,
  depth: 0,
  attachments: [],
  reactions: [],
  pinned: false,
  ...more,
});
const MESSAGES = [
  row(0, { body: "I wrote the plan.", blocks: [{ type: "goal", data: { kind: "draft", goalId: "gol_web" } }] }),
  row(1, { body: "Welcome." }),
  row(2, {
    blocks: [
      block("b1", {
        state: "failed",
        turnId: "tr_1",
        code: "provider.auth_failed",
        message: "Your AI account needs you to sign in again.",
      }),
    ],
  }),
  row(3, { blocks: [block("b2", { state: "waiting_approval", turnId: "tr_2", taskId: "tsk_1" })] }),
  row(4, { blocks: [{ type: "vault_request", v: 1, id: "b3", traceId: "t", data: { requestId: "vrq_1", name: "Stripe" } }] }),
  row(5, { author: { kind: "person", id: "usr_me" }, kind: "text", body: "Thanks, both." }),
];

async function open(level: string | null, guest = true, drafts?: Map<string, string>, sends = true) {
  const asked: string[] = [];
  const posted: string[] = [];
  const deleted: { threadId: string; messageId: string }[] = [];
  let now = level;
  let title = "partners";
  const heard = new Set<() => void>();
  const named = new Set<() => void>();
  const client = {
    changes: { subscribe: (f: () => void) => (heard.add(f), () => heard.delete(f)) },
    session: {
      read: (k: string) =>
        k === "me"
          ? { id: "usr_me", name: "Gus", ...(guest ? { guest: true } : {}) }
          : k === "principals"
            ? guest && now === "none"
              ? []
              : [{ id: "agt_a", name: "Dex", kind: "agent" }]
            : {},
      subscribe: (f: () => void) => (named.add(f), () => named.delete(f)),
    },
    call: (cap: string, input: Record<string, unknown>) => {
      asked.push(cap);
      // the server gives nothing of a chat to somebody who was taken out of it
      if (guest && now === "none" && cap !== "access.reach") return Promise.reject(new Error("refused " + cap));
      if (cap === "chat.messages.list") return Promise.resolve({ messages: MESSAGES, hasMore: false });
      if (cap === "access.reach" && now !== null)
        return Promise.resolve({ items: [{ type: "thread", id: "th_c", level: now }] });
      if (cap === "threads.get")
        return Promise.resolve({
          thread: { threadId: "th_c", kind: "channel", title, agents: [], members: [], createdAt: NOW },
        });
      if (cap === "threads.list" && !guest)
        return Promise.resolve({
          threads: [{ threadId: "th_c", kind: "chat", title, agents: [], members: [], createdAt: NOW }],
        });
      if (cap === "chat.post" && sends) return (posted.push(String(input["body"])), Promise.resolve({ message: {} }));
      if (cap === "chat.delete_message")
        return (deleted.push({ threadId: String(input["threadId"] ?? ""), messageId: String(input["messageId"] ?? "") }), Promise.resolve({ ok: true }));
      return Promise.reject(new Error("refused " + cap));
    },
  } as unknown as LiveClient;
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = {
    view: "room",
    id: "c:th_c",
    theme: "light",
    data: createLiveProvider(client, maps, clock),
    now: clock.now,
    later: clock.later,
    onAction: () => {},
    onOpen: () => {},
    ...(drafts ? { drafts } : {}),
  };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  return {
    room,
    asked,
    posted,
    deleted,
    advance: async (ms: number) => {
      clock.advance(ms);
      await settle();
    },
    acts: () => [...new Set(findAll(room.tree(), (v) => v.act !== undefined).map((v) => v.act))].sort(),
    has: (cls: string) => findAll(room.tree(), (v) => hasCls(v, cls)),
    box: () => findAll(room.tree(), (v) => v.tag === "textarea").length === 1,
    text: () => textOf(room.tree()),
    async becomes(l: string) {
      now = l;
      for (const f of [...heard]) f();
      await settle();
      // the names of who is in the chat arrive after the chat itself
      for (const f of [...named]) f();
      await settle();
    },
  };
}

test("a guest who may write is offered sending and their own say on messages, nothing else", async () => {
  const c = await open("use");
  assert.match(c.text(), /Welcome\./);
  assert.match(c.text(), /sign in again/, "what happened is still said");
  assert.deepEqual(c.acts(), ["heart", "mcopy", "msgmenu", "pick-day", "reply", "send"]);
  assert.equal(c.has("askc").length, 0, "a request for an OK is not theirs to answer");
  assert.equal(c.asked.includes("tasks.get"), false, "nor is it read");
  assert.equal(c.asked.includes("engine.crew.status"), false, "who is helping is never asked for a guest: the server refuses it");
  assert.match(c.text(), /Needs a key: Stripe/, "a missing key is a line to them, never nothing");
  assert.equal(c.asked.some((x) => x.startsWith("vault.")), false, "and the Vault is not asked");
  assert.match(c.text(), /I wrote the plan\./);
  assert.equal(c.asked.includes("goals.get"), false, "a goal is not theirs to start, so it is not read either");
  c.room.input("field", "Hello");
  assert.equal(c.room.key("field", "Enter"), true);
  await settle();
  assert.deepEqual(c.posted, ["Hello"]);
});

test("a guest has More only on their own message: on anybody else's it would open an empty box", async () => {
  const c = await open("use");
  const more = () => findAll(c.room.tree(), (v) => v.act === "msgmenu").map((v) => v.data?.["id"]);
  assert.deepEqual(more(), ["m5"]);
  await c.room.act("msgmenu", { id: "m1" });
  assert.equal(c.has("rm-mmenu").length, 0, "nor by a right click");
  await c.room.act("msgmenu", { id: "m5" });
  const rows = findAll(c.has("rm-mmenu")[0]!, (v) => v.tag === "button").map(textOf);
  assert.deepEqual(rows, ["Edit", "Delete"]);
});

test("a guest may delete their own message with Undo, and the server is told only once the Undo has passed", async () => {
  const c = await open("use");
  await c.room.act("msgmenu", { id: "m5" });
  await c.room.act("msgdel", { id: "m5" });
  assert.equal(c.has("rm-mmenu").length, 0);
  assert.doesNotMatch(c.text(), /Thanks, both\./);
  assert.equal(c.has("rm-undo").length, 1);
  await c.room.act("msgundo", { id: "m5" });
  assert.match(c.text(), /Thanks, both\./);
  await c.advance(10_000);
  assert.deepEqual(c.deleted, [], "Undo put it back without telling the server");
  await c.room.act("msgdel", { id: "m5" });
  await c.advance(10_000);
  assert.deepEqual(c.deleted, [{ threadId: "th_c", messageId: "m5" }]);
  assert.equal(c.has("rm-undo").length, 0);
});

test("a guest sees the chat's own name, and the box does not name one agent as the one who gets it", async () => {
  const c = await open("use");
  assert.equal(textOf(c.has("rm-proj")[0]!), "partners");
  assert.equal(c.room.hint(), "Message");
});

test("a member still has every button", async () => {
  const c = await open(null, false);
  for (const a of ["msgmenu", "cmopen", "attach", "retry", "send"]) assert.ok(c.acts().includes(a), a);
  await c.room.act("cmopen");
  for (const a of ["copyctx", "huddle"]) assert.ok(c.acts().includes(a), a);
  assert.equal(c.asked.includes("access.reach"), false);
  assert.ok(c.asked.includes("goals.get"));
});

test("the chat options are a member's: a guest has no button for them, and asking for them anyway opens nothing", async () => {
  const m = await open(null, false);
  assert.ok(m.acts().includes("cmopen"));
  await m.room.act("cmopen");
  assert.equal(m.has("rm-chat").length, 1);
  for (const level of ["use", "view"]) {
    const c = await open(level);
    assert.equal(c.acts().includes("cmopen"), false);
    const before = c.asked.length;
    for (const a of ["cmopen", "cmact", "cmyes", "cmsave"]) await c.room.act(a, { k: "leave" });
    await settle();
    assert.equal(c.room.state.chat, null);
    assert.equal(c.has("rm-chat").length, 0);
    assert.equal(c.asked.length, before);
  }
});

test("a guest who may only read has no message box, and nothing sends", async () => {
  const c = await open("view");
  assert.equal(c.box(), false);
  assert.match(c.text(), /You can read this chat, but not write in it\./);
  assert.deepEqual(c.acts(), ["mcopy", "pick-day"], "they may still copy the words and go to a day");
  c.room.state.draft = "Hello";
  c.room.key("field", "Enter");
  assert.equal(c.room.say("Hello"), false);
  await c.room.act("send");
  await settle();
  assert.deepEqual(c.posted, []);
});

test("until the server has said what a guest may do there is no message box and no claim about it", async () => {
  const c = await open(null);
  assert.equal(c.box(), false);
  assert.doesNotMatch(c.text(), /not write/);
});

test("what a guest may not do is refused by the page too, not only hidden", async () => {
  const c = await open("use");
  const before = c.asked.length;
  for (const a of ["stop", "retry", "continue", "huddle", "answer", "thread-new"])
    await c.room.act(a, { id: "m1", turn: "tr_1", answer: "yes" });
  assert.equal(c.asked.length, before);
});

test("the message box follows a change while the chat is open, and a guest who is taken out sees it close", async () => {
  const c = await open("view");
  await c.becomes("use");
  assert.equal(c.box(), true);
  await c.becomes("none");
  assert.equal(c.box(), false);
  assert.doesNotMatch(c.text(), /Welcome\./);
  assert.match(c.text(), /This chat is not here, or you may not see it\./);
});

test("a guest who was taken out and opens the chat's address again reads why it is empty, and it opens once they are let back in", async () => {
  const c = await open("none");
  assert.match(c.text(), /This chat is not here, or you may not see it\./);
  assert.equal(c.box(), false);
  const before = c.asked.filter((x) => x === "chat.messages.list").length;
  await c.becomes("none");
  assert.equal(c.asked.filter((x) => x === "chat.messages.list").length, before, "it is not asked for again and again");
  await c.becomes("use");
  await isOpen(c);
});

test("a guest who is taken out and let back in while they look at the chat has all of it again, and can write", async () => {
  const c = await open("use");
  await c.becomes("none");
  assert.doesNotMatch(c.text(), /Welcome\./);
  await c.becomes("use");
  await isOpen(c);
});

/** The chat stands open whole: its name, its messages, who wrote them, and a message box that sends. */
async function isOpen(c: Awaited<ReturnType<typeof open>>): Promise<void> {
  assert.equal(textOf(c.has("rm-proj")[0]!), "partners");
  assert.match(c.text(), /Welcome\./);
  assert.match(c.text(), /Dex/, "who wrote it has a name");
  assert.doesNotMatch(c.text(), /not here/);
  assert.equal(c.box(), true);
  c.room.input("field", "Back again");
  c.room.key("field", "Enter");
  await settle();
  assert.deepEqual(c.posted, ["Back again"]);
}

test("a half-written message is there again when the guest comes back to the chat, and gone once it is sent", async () => {
  keepIn(null);
  const drafts = new Map<string, string>([["th_other", "for the other chat"]]);
  const c = await open("use", true, drafts);
  assert.equal(c.room.state.draft, "", "words for another chat are not shown here");
  c.room.input("field", "Half a sent");
  c.room.destroy();
  const back = await open("use", true, drafts);
  assert.equal(back.room.state.draft, "Half a sent");
  back.room.key("field", "Enter");
  await settle();
  assert.deepEqual(back.posted, ["Half a sent"]);
  back.room.destroy();
  assert.equal((await open("use", true, drafts)).room.state.draft, "");
  assert.equal(drafts.get("th_other"), "for the other chat");
});

test("a message that could not be sent waits in its chat, also when the guest has gone to another one", async () => {
  keepIn(null);
  const drafts = new Map<string, string>();
  const c = await open("use", true, drafts, false);
  c.room.input("field", "Keep me");
  c.room.key("field", "Enter");
  c.room.destroy();
  await settle();
  assert.equal((await open("use", true, drafts)).room.state.draft, "Keep me");
});

test("a file a guest pastes or drops is refused and said, and their words still send", async () => {
  const c = await open("use");
  assert.equal(c.room.addFiles([{ name: "shot.png" } as File]), false);
  assert.match(c.text(), /Guests can.t send files/);
  assert.doesNotMatch(c.text(), /shot\.png/);
  c.room.input("field", "hello");
  await c.room.act("send");
  await settle();
  assert.deepEqual(c.posted, ["hello"]);
});
