// An answered question is one line where it was asked, with the answer in words. The message that carries the answer to the agent is not drawn again as something the person typed.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import type { SurfaceCtx } from "../surface.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import { q, settle } from "./test-boot.ts";
import { textOf } from "./vnode.ts";

const NOW = 1797498000000;
const options = [{ key: "a", label: "All clinics" }, { key: "b", label: "Only the ones who asked" }];

async function open(question: object, said: string, mine = "Answered: typed by me") {
  const base = { v: 1, traceId: "t", depth: 0, attachments: [], reactions: [], mentions: [] };
  const rows = [
    { ...base, messageId: "m1", threadSeq: 1, author: { kind: "agent", id: "agt_a" }, kind: "agent", body: "", createdAt: NOW, blocks: [{ v: 1, traceId: "t", id: "b1", type: "question", state: "done", data: { mode: "single", prompt: "Which clinics?", options, ...question } }] },
    { ...base, messageId: "m2", threadSeq: 2, author: { kind: "person", id: "usr_me" }, kind: "text", body: said, createdAt: NOW + 1, blocks: [{ v: 1, traceId: "t", id: "b1_echo", type: "card_answer", state: "done", data: { blockId: "b1" } }] },
    { ...base, messageId: "m3", threadSeq: 3, author: { kind: "person", id: "usr_me" }, kind: "text", body: mine, createdAt: NOW + 2, blocks: [] },
  ];
  const client: LiveClient = {
    changes: { subscribe: () => () => undefined },
    session: { read: (k) => (k === "me" ? { id: "usr_me", name: "Jordan" } : k === "principals" ? [] : {}), subscribe: () => () => {} },
    call: (cap) => {
      if (cap === "threads.list") return Promise.resolve({ threads: [{ threadId: "th_c", kind: "chat", title: "Today", agents: [{ agentId: "agt_a", mode: "lead" }], members: [], createdAt: NOW }] });
      if (cap === "chat.messages.list") return Promise.resolve({ messages: rows, hasMore: false });
      if (cap === "engine.live_turns") return Promise.resolve({ turns: [] });
      return Promise.reject(new Error("unexpected " + cap));
    },
  };
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  await room.ready;
  await settle();
  return { fact: q(room, "ft").map(textOf), page: textOf(room.tree()) };
}

test("the line says the answer's words, and the carried message is not drawn", async () => {
  const r = await open({ answer: ["b"] }, "Answered: Only the ones who asked (b)");
  assert.deepEqual(r.fact, ["Only the ones who asked Which clinics?"]);
  assert.ok(!r.page.includes("Answered: Only"));
  assert.ok(r.page.includes("Answered: typed by me"), "words a person typed themselves stay");
});

test("an answer in one's own words stands on the line as written", async () => {
  const r = await open({ answer: { other: "Ask Lena first" } }, "Answered: Ask Lena first");
  assert.deepEqual(r.fact, ["Ask Lena first Which clinics?"]);
});
