// An open chat asks the Space only when something changed. Where the feed does not carry every change (the Chrome panel) it still looks by itself.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import { settle } from "./test-boot.ts";
import { textOf } from "./vnode.ts";
import { POLL_MS } from "./watches.ts";

const NOW = 1797498000000;

async function open(feed: "every" | "some") {
  const clock = createTestClock(NOW);
  const listeners = new Set<() => void>();
  const calls: string[] = [];
  const msg = (n: number, body: string) => ({ messageId: "m" + n, threadSeq: n, author: { kind: "person", id: "usr_me" }, kind: "text", body, blocks: [], createdAt: NOW - 1000 + n, depth: 0, attachments: [], reactions: [], pinned: false });
  const messages = [msg(1, "Hello there")];
  const turns: unknown[] = [];
  const client = {
    changes: { subscribe: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)), ...(feed === "every" ? { every: true } : {}) },
    session: { read: (k: string) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [{ id: "usr_me", name: "Jordan", kind: "person" }] : {}), subscribe: () => () => undefined },
    call: async (cap: string) => {
      // "this chat is on screen" is said by the clock and reads nothing (opened.test.ts)
      if (cap === "sites.chat_viewing") return { ok: true };
      calls.push(cap);
      if (cap === "threads.list") return { threads: [{ threadId: "th_1", kind: "chat", title: "Fee", starter: "usr_me", agents: [], members: [], createdAt: NOW, listed: true, planMode: false }] };
      if (cap === "chat.messages.list") return { messages: [...messages], hasMore: false };
      if (cap === "engine.live_turns") return { turns: [...turns] };
      throw Object.assign(new Error("no " + cap), { code: "authz.denied" });
    },
  } as unknown as LiveClient;
  const room = createRoom({ view: "room", id: "c:th_1", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} }, () => {});
  await room.ready;
  await settle();
  const wait = async (n = 1): Promise<void> => {
    for (let i = 0; i < n; i++) {
      clock.advance(POLL_MS);
      await settle();
    }
  };
  const fire = async (): Promise<void> => {
    for (const l of [...listeners]) l();
    await settle();
  };
  return { room, calls, turns, wait, fire, post: (t: string) => messages.push(msg(messages.length + 1, t)), words: () => textOf(room.tree()) };
}

test("an open chat looks once more after it opened, then asks nothing while nothing changes", async () => {
  const c = await open("every");
  c.post("Said while the page was still connecting");
  await c.wait();
  assert.match(c.words(), /still connecting/, "what came before the live line was up is not missed");
  const asked = c.calls.length;
  await c.wait(10);
  assert.deepEqual(c.calls.slice(asked), []);
  c.room.destroy();
});

test("a message shows as soon as the Space says something changed", async () => {
  const c = await open("every");
  await c.wait(2);
  c.post("The fee is agreed");
  await c.fire();
  assert.match(c.words(), /The fee is agreed/);
  c.room.destroy();
});

test("where the feed carries only some changes the chat still looks by itself", async () => {
  const c = await open("some");
  await c.wait(3);
  c.post("The fee is agreed");
  await c.wait();
  assert.match(c.words(), /The fee is agreed/);
  c.room.destroy();
});

test("while somebody is at work the helpers are still looked after, and that ends with the work", async () => {
  const c = await open("every");
  await c.wait(2);
  const crew = (): number => c.calls.filter((x) => x !== "chat.messages.list" && x !== "engine.live_turns" && x !== "threads.list").length;
  c.turns.push({ turnId: "tu_1", threadId: "th_1", agentId: "agt_1", text: "Looking", state: "running" });
  await c.fire();
  const before = crew();
  await c.wait(3);
  assert.ok(crew() >= before + 3, "asked at each look: " + c.calls.join());
  c.turns.length = 0;
  await c.fire();
  const after = c.calls.length;
  await c.wait(5);
  assert.deepEqual(c.calls.slice(after), []);
  c.room.destroy();
});
