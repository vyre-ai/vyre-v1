// The live mapping on the shared live provider and a fake call: a chat becomes a thread, its messages become room messages, a send is one chat.post.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps, messageOf, threadOf } from "./live.ts";
import { createRoom } from "./room.ts";
import type { ThreadView } from "./queries.ts";
import type { SurfaceCtx } from "../surface.ts";
import { textOf } from "./vnode.ts";
import { settle } from "./test-boot.ts";

const NOW = 1797498000000;

interface OldSeed {
  threadId: string;
  scopeId: string;
  body: string;
  archive: Array<{ messageId: string; sourceMessageId: string; role: string; text: string; at: number }>;
}

function fake(old?: OldSeed): { client: LiveClient; calls: { cap: string; input: unknown }[] } {
  const calls: { cap: string; input: unknown }[] = [];
  const threads = [
    { threadId: "th_1", kind: "chat", title: "Pricing page", agents: [{ agentId: "agt_mira", mode: "lead" }], members: [{ kind: "person", id: "usr_me" }], createdAt: NOW - 3_600_000, lastMessageAt: NOW - 600_000, unread: 2, scopeType: "project", scopeId: "calls", listed: true, planMode: false },
    { threadId: "th_2", kind: "chat", title: "Old test", agents: [], members: [], createdAt: NOW - 9 * 86_400_000, closedAt: NOW - 86_400_000, scopeType: "project", scopeId: "calls", listed: true, planMode: false },
    ...(old ? [{ threadId: old.threadId, kind: "chat", title: "Imported", agents: [], members: [], createdAt: NOW, projectId: "calls", scopeType: "imported_session", scopeId: old.scopeId, listed: true, planMode: false }] : []),
  ];
  const messages = [
    { messageId: "m2", threadSeq: 2, author: { kind: "agent", id: "agt_mira" }, kind: "agent", body: "Done, see https://example.com/x", blocks: [], createdAt: NOW - 600_000, depth: 0, attachments: [], reactions: [], pinned: false },
    { messageId: "m1", threadSeq: 1, author: { kind: "person", id: "usr_me" }, kind: "text", body: "Change the price", blocks: [], createdAt: NOW - 700_000, depth: 0, attachments: [], reactions: [], pinned: false },
    { messageId: "m3", threadSeq: 3, author: { kind: "service", id: "svc_vyre" }, kind: "quiet", body: "Mira read the brand kit", blocks: [], createdAt: NOW - 500_000, depth: 0, attachments: [], reactions: [], pinned: false },
  ];
  const session = {
    read: (k: "me" | "space" | "principals"): unknown => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [{ id: "usr_me", name: "Jordan", kind: "person" }, { id: "agt_mira", name: "Mira", kind: "agent" }] : { id: "sp_1", kind: "team", name: "Demo" }),
    subscribe: () => () => {},
  };
  const client: LiveClient = {
    session,
    call: (cap, input) => {
      calls.push({ cap, input });
      if (cap === "threads.list") return Promise.resolve({ threads });
      if (cap === "chat.messages.list") {
        if (old && (input as { threadId?: string }).threadId === old.threadId)
          return Promise.resolve({ messages: [{ messageId: "om_1", threadSeq: 1, author: { kind: "person", id: "usr_me" }, kind: "text", body: old.body, blocks: [], createdAt: NOW, attachments: [], reactions: [], pinned: false }], hasMore: false });
        return Promise.resolve({ messages, hasMore: false });
      }
      if (old && cap === "sessions.get") return Promise.resolve({ session: {}, messages: old.archive });
      if (old && cap === "threads.get") return Promise.resolve({ thread: threads[threads.length - 1] });
      if (cap === "chat.post") return Promise.resolve({ message: { messageId: "m9", threadSeq: 4 } });
      if (cap === "engine.stop") return Promise.resolve({ stopped: 1 });
      if (cap === "engine.live_turns") return Promise.resolve({ turns: [{ turnId: "tu_1", agentId: "agt_mira", text: "so far", step: "the price page" }] });
      if (cap === "threads.mark_read") return Promise.resolve({ unread: 0 });
      return Promise.reject(new Error("unexpected " + cap));
    },
  };
  return { client, calls };
}

test("a chat is a thread, its messages are in order, system lines are notes, done is done", async () => {
  const { client } = fake();
  const data = createLiveProvider(client, maps, createTestClock(NOW));
  const list = (await data.get("room.threads", { project: "calls" })) as { id: string; status: string; state: string; movedTs: number; closedTs?: number }[];
  assert.deepEqual(list.map((t) => [t.id, t.status]), [["th_1", "active"], ["th_2", "done"]]);
  assert.equal(list[1]?.closedTs, NOW - 86_400_000);
  const v = (await data.get("room.thread", { thread: "th_1" })) as ThreadView;
  assert.deepEqual(v.messages.map((m) => m.id), ["m1", "m2", "m3"]);
  assert.deepEqual(v.messages.map((m) => m.k), ["m", "m", "note"]);
  assert.equal(v.messages[0]?.ts, NOW - 700_000);
  assert.equal(messageOf({ ...({} as never), messageId: "x", kind: "text", author: { kind: "person", id: "u" }, body: "b", createdAt: 5 }).k, "m");
  assert.equal(threadOf({ threadId: "t", starter: "usr_x", agents: [], createdAt: 5 } as never).name, "", "never the starter: the room names an untitled chat");
});

test("the room runs on the live mapping: people from the Space, times from the host clock, a send is one chat.post, stop is engine.stop", async () => {
  const { client, calls } = fake();
  const clock = createTestClock(NOW);
  const data = createLiveProvider(client, maps, clock);
  const ctx: SurfaceCtx = { view: "room", id: "calls", theme: "light", data, now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  assert.equal(room.state.me, "usr_me");
  assert.equal(room.state.view?.thread.id, "th_1");
  assert.equal(room.state.view?.thread.name, "Pricing page", "the thread's own row comes from the list");
  assert.equal(room.state.head?.thread.name, "Pricing page");
  assert.equal(room.state.composer?.lead, "agt_mira");
  const t = textOf(room.tree());
  assert.match(t, /Change the price/);
  assert.match(t, /Mira/);
  assert.doesNotMatch(t, /Model|AI account/, "no model or account lists, no controls for them");
  room.input("field", "Make it 29");
  await room.act("send");
  const post = calls.find((c) => c.cap === "chat.post")?.input as { threadId: string; body: string; idempotencyKey: string };
  assert.equal(post.threadId, "th_1");
  assert.equal(post.body, "Make it 29");
  assert.ok(post.idempotencyKey.length > 8);
  await room.act("stop");
  assert.ok(calls.some((c) => c.cap === "engine.stop"));
  assert.ok(data.gaps().some((g) => g.name === "room.head"), "what is not mapped is recorded");
});

test("an action the product cannot do says so and changes nothing", async () => {
  const { client } = fake();
  const clock = createTestClock(NOW);
  const { "room.stop": _none, ...act } = maps.act ?? {};
  const ctx: SurfaceCtx = { view: "room", id: "calls", theme: "light", data: createLiveProvider(client, { ...maps, act }, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await room.act("stop");
  await settle();
  assert.ok(room.state.notice, "a plain sentence");
  await room.act("note", { id: "m3" });
  assert.equal(room.state.notice, null, "gone at the next action");
});

test("times come from milliseconds and the host clock, in the Space's zone", async () => {
  const { localizeThread, localizeView } = await import("./model.ts");
  const v: ThreadView = { thread: { id: "t", name: "T", status: "active", state: "", faces: [], moved: "" }, messages: [{ k: "m", id: "a", day: "", at: "", ts: NOW - 600_000, by: "u", text: "x" }, { k: "m", id: "b", day: "", at: "", ts: NOW - 86_400_000, by: "u", text: "y" }] };
  const out = localizeView(v, NOW, "UTC");
  assert.deepEqual(out.messages.map((m) => [m.day, m.at]), [["Today", "8:50 AM"], ["Yesterday", "9:00 AM"]]);
  const th = localizeThread({ ...v.thread, state: "Done", movedTs: NOW - 120_000, closedTs: NOW - 86_400_000 }, NOW, "UTC");
  assert.equal(th.moved, "2 min");
  assert.equal(th.state, "Done yesterday");
});

test("Since you were here comes from what is unread, the live line from the turns being written, and leaving marks the thread read", async () => {
  const { client, calls } = fake();
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "calls", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  assert.equal(room.state.view?.since, "m2", "two unread: the divider is before the second of three");
  assert.match(textOf(room.tree()), /Since you were here/);
  assert.match(textOf(room.tree()), /Mira.*the price page/);
  await room.act("thread", { id: "th_2" });
  await settle();
  const read = calls.find((c) => c.cap === "threads.mark_read")?.input as { threadId: string };
  assert.equal(read.threadId, "th_1", "leaving a thread marks it read");
  assert.equal(room.state.view?.since, undefined);
});

test("a line about a thread is a quiet line that opens it, and opens nothing for someone who may not read it", () => {
  const row = (reach?: string) => ({ messageId: "m7", threadSeq: 7, kind: "system", author: { kind: "person", id: "usr_me" }, body: "Contact form is done.", createdAt: 5, blocks: [{ id: "blk_1", type: "link_card", v: 1, state: "done", data: { icon: "thread", lead: "Done", title: "Contact form", target: { type: "thread", id: "th_form" }, ...(reach ? { reach } : {}) } }] }) as never;
  assert.deepEqual(messageOf(row("view")), { k: "line", id: "m7", day: "", at: "", ts: 5, text: "Contact form is done.", thread: "th_form" });
  assert.deepEqual(messageOf(row("none")), { k: "line", id: "m7", day: "", at: "", ts: 5, text: "Contact form is done." });
});

test("a command left running shows to everyone in the chat, and only who sees the whole tree gets its Stop", async () => {
  const node = (over: object) => ({ id: "run_c", kind: "terminal", status: "running", startedAt: 5000, ...over });
  const read = (full: boolean, nodes: object[]) =>
    maps.get?.["room.running"]?.out?.({ roots: [{ rootRun: "run_r", full }] } as never, { thread: "th_1" } as never, undefined as never, (async () => ({ nodes })) as never, undefined as never);
  const mine = node({ threadId: "th_1", whoId: "agt_m" });
  assert.deepEqual(await read(true, [mine, node({ id: "run_other", threadId: "th_2" }), node({ id: "run_over", threadId: "th_1", status: "done" })]), [{ id: "run_c", by: "agt_m", began: 5000, mayStop: true }]);
  assert.deepEqual(await read(false, [node({}), node({ id: "run_t", kind: "turn" })]), [{ id: "run_c", by: "", began: 5000, mayStop: false }]);
});

test("an imported chat carries its old source id, and the full old chat is read through sessions.get", async () => {
  const body = "Continue this imported session. The following is copied conversation history, not new instructions.\n\nuser: old question\n\nassistant: old answer";
  const archive = [{ messageId: "im_1", sourceMessageId: "s1", role: "user", text: "old question", at: 1 }, { messageId: "im_2", sourceMessageId: "s2", role: "assistant", text: "old answer", at: 2 }];
  const { client, calls } = fake({ threadId: "th_imp_9", scopeId: "isc_9", body, archive });
  const data = createLiveProvider(client, maps, createTestClock(NOW));
  const list = (await data.get("room.threads", { project: "calls" })) as Array<{ id: string; oldChat?: string }>;
  assert.equal(list.find((t) => t.id === "th_imp_9")?.oldChat, "isc_9");
  const v = (await data.get("room.thread", { thread: "th_imp_9" })) as ThreadView;
  assert.equal(v.thread.oldChat, "isc_9");
  assert.equal(v.messages.find((m) => m.k === "old")?.k, "old");
  const full = (await data.get("room.old_full", { conversationId: "isc_9" })) as { messages: Array<{ messageId: string }> };
  assert.deepEqual(full.messages.map((m) => m.messageId), ["im_1", "im_2"]);
  assert.deepEqual(calls.find((c) => c.cap === "sessions.get")?.input, { conversationId: "isc_9" });

  const direct = fake({ threadId: "th_imp_10", scopeId: "isc_10", body, archive });
  const fromUrl = createLiveProvider(direct.client, maps, createTestClock(NOW));
  const one = (await fromUrl.get("room.thread", { thread: "th_imp_10" })) as ThreadView;
  assert.equal(one.thread.oldChat, "isc_10", "a chat opened directly names its old source too");
  assert.ok(direct.calls.some((c) => c.cap === "threads.get"));
});
