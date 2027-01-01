// A message with answers under it says so in the chat, on computer and on phone, and the line opens them.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import type { SurfaceCtx, SurfaceTarget } from "../surface.ts";
import { maps as phoneMaps } from "../phone/live.ts";
import { viewThread } from "../phone/threads.ts";
import type { Thread } from "../phone/types.ts";
import { maps } from "./live.ts";
import { viewSig } from "./model.ts";
import type { ThreadView } from "./queries.ts";
import { createRoom } from "./room.ts";
import { findAll, hasCls, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { settle } from "./test-boot.ts";

const NOW = 1797498000000;

function fake(o: { repliers?: string[]; count?: number; refused?: boolean; waits?: () => object[] } = {}): LiveClient {
  const chat = { threadId: "th_1", kind: "chat", title: "Launch", agents: [], members: [{ kind: "person", id: "usr_me" }], createdAt: NOW - 3_600_000, scopeType: "project", scopeId: "calls", listed: true, planMode: false };
  const child = { threadId: "th_r", kind: "thread", parentThreadId: "th_1", parentMessageId: "m1", agents: [], createdAt: NOW - 1000, replyCount: o.count ?? 1, repliers: (o.repliers ?? ["usr_cla"]).map((id) => ({ kind: "person", id })), listed: false, planMode: false };
  const messages = [
    { messageId: "m1", threadSeq: 1, author: { kind: "person", id: "usr_me" }, kind: "text", body: "@Clara can you check it", blocks: [], createdAt: NOW - 700_000, depth: 0, attachments: [], reactions: [], pinned: false },
    { messageId: "m2", threadSeq: 2, author: { kind: "person", id: "usr_cla" }, kind: "text", body: "Morning all", blocks: [], createdAt: NOW - 600_000, depth: 0, attachments: [], reactions: [], pinned: false },
  ];
  const people = [{ id: "usr_me", name: "Jordan", kind: "person" }, { id: "usr_cla", name: "Clara", kind: "person" }, { id: "usr_ben", name: "Ben", kind: "person" }];
  const session = { read: (k: "me" | "space" | "principals"): unknown => (k === "me" ? people[0] : k === "principals" ? people : { id: "sp_1", kind: "team", name: "Demo" }), subscribe: () => () => {} };
  return {
    session,
    call: (cap, input) => {
      if (cap === "threads.list") {
        if (!(input as { parentThreadId?: string }).parentThreadId) return Promise.resolve({ threads: [chat] });
        return o.refused ? Promise.reject(new Error("not for a guest")) : Promise.resolve({ threads: [child] });
      }
      if (cap === "chat.messages.list") return Promise.resolve({ messages, hasMore: false });
      if (cap === "tasks.needs_you" && !(input as { askedIn?: string }).askedIn && o.waits) return Promise.resolve({ items: o.waits(), total: o.waits().length });
      if (cap === "engine.live_turns") return Promise.resolve({ turns: [] });
      return Promise.reject(new Error("unexpected " + cap));
    },
  };
}

async function open(client: LiveClient, canBeside?: () => boolean) {
  const clock = createTestClock(NOW);
  const opened: SurfaceTarget[] = [];
  const data = createLiveProvider(client, maps, clock);
  const ctx: SurfaceCtx = { view: "room", id: "calls", theme: "light", data, now: clock.now, later: clock.later, onAction: () => {}, onOpen: (t) => void opened.push(t), ...(canBeside ? { canBeside } : {}) };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  return { room, opened };
}

test("one answer under a message shows one line with who wrote it, and a press opens it", async () => {
  const { room, opened } = await open(fake());
  assert.match(textOf(room.tree()), /1 reply from Clara/);
  assert.equal(textOf(room.tree()).match(/repl(y|ies) from/g)?.length, 1, "only under the message that has one");
  await room.act("thread", { id: "th_r" });
  assert.deepEqual(opened, [{ kind: "chat", id: "th_r" }]);
});

test("from the main chat on a wide screen the replies line opens them beside it, not over it", async () => {
  const { room, opened } = await open(fake(), () => true);
  const line = findAll(room.tree(), (v) => hasCls(v, "rm-replies"))[0] as VNode;
  (room.state.threads.find((t) => t.id === "th_1") as { main?: boolean }).main = true;
  await room.act(line.act as string, line.data as Record<string, string>);
  assert.deepEqual(opened, [{ kind: "chat", id: "th_r", title: "Thread", beside: true }]);
  assert.equal(room.state.view?.thread.id, "th_1", "the main chat stays");
});

test("a thread opened beside is headed by the message it answers, not by who answers", async () => {
  const clock = createTestClock(NOW);
  const client = fake();
  const call: LiveClient["call"] = (cap, input) =>
    cap === "threads.get" ? Promise.resolve({ thread: { threadId: "th_r", kind: "thread", title: "Clara", parentThreadId: "th_1", parentMessageId: "m1", agents: [], createdAt: NOW - 1000, listed: false, planMode: false } }) : client.call(cap, input);
  const told: Array<Record<string, unknown>> = [];
  const ctx: SurfaceCtx = { view: "room", id: "c:th_r", beside: true, theme: "light", data: createLiveProvider({ ...client, call }, maps, clock), now: clock.now, later: clock.later, onAction: (a) => void told.push(a), onOpen: () => {} };
  await createRoom(ctx, () => {}).ready;
  await settle();
  assert.deepEqual(told.filter((a) => a["type"] === "thread").map((a) => a["title"]), ["Reply to “@Clara can you check it”"]);
});

test("several answers name the people, and many are not all listed", async () => {
  const two = await open(fake({ count: 3, repliers: ["usr_cla", "usr_ben"] }));
  assert.match(textOf(two.room.tree()), /3 replies from Clara and Ben/);
  const many = await open(fake({ count: 9, repliers: ["usr_cla", "usr_ben", "usr_me"] }));
  assert.match(textOf(many.room.tree()), /9 replies from Clara, Ben and others/);
});

test("the phone reads the same, and shows a line that opens the answers", async () => {
  const data = createLiveProvider(fake(), phoneMaps, createTestClock(NOW));
  const thread = (await data.get("phone.thread", { id: "calls:th_1" })) as Thread;
  const html = viewThread(thread, {}, "", { me: "usr_me", names: { usr_cla: "Clara" } });
  assert.match(html, /data-a="thread-note" data-id="th_r">1 reply from Clara</);
});

test("when the answers can not be read, the chat still opens", async () => {
  const { room } = await open(fake({ refused: true }));
  assert.match(textOf(room.tree()), /Morning all/);
  assert.doesNotMatch(textOf(room.tree()), /reply from/);
});

const question = { task: { id: "tsk_1", kind: "answer", source: { kind: "chat", id: "th_r" } }, reason: "ready", yourTurn: true };
const heldAct = { task: { id: "tsk_2", kind: "approve", source: { kind: "gate", id: "hold_1" }, askThreadId: "th_r" }, reason: "ready", yourTurn: true };

test("answers that wait for this person say so in the place of the count, on computer and on phone, and still open", async () => {
  for (const item of [question, heldAct]) {
    const client = fake({ count: 3, waits: () => [item] });
    const { room, opened } = await open(client);
    assert.match(textOf(room.tree()), /Waits for you/);
    assert.doesNotMatch(textOf(room.tree()), /3 replies/);
    await room.act("thread", { id: "th_r" });
    assert.deepEqual(opened, [{ kind: "chat", id: "th_r" }]);
    const thread = (await createLiveProvider(client, phoneMaps, createTestClock(NOW)).get("phone.thread", { id: "calls:th_1" })) as Thread;
    assert.match(viewThread(thread, {}, "", { me: "usr_me", names: {} }), /class="ms-re ask" data-a="thread-note" data-id="th_r">Waits for you</);
  }
});

test("what waits elsewhere, for somebody else, or was handled already leaves the count", async () => {
  const elsewhere = { ...question, task: { ...question.task, source: { kind: "chat", id: "th_other" } } };
  const { yourTurn: _, ...notMine } = question;
  for (const item of [elsewhere, notMine, { ...question, handledBy: "usr_ben" }]) {
    const { room } = await open(fake({ count: 3, waits: () => [item] }));
    assert.match(textOf(room.tree()), /3 replies from Clara/);
    assert.doesNotMatch(textOf(room.tree()), /Waits for you/);
  }
});

test("a chat whose thread was answered looks different, so it is drawn again", () => {
  const view = (waits: boolean) => ({ thread: {}, messages: [{ k: "m", id: "m1", text: "a", replies: { thread: "th_r", count: 3, by: [], ...(waits ? { waits: true } : {}) } }] }) as unknown as ThreadView;
  assert.notEqual(viewSig(view(true)), viewSig(view(false)));
});
