// The beginning of a long chat can be reached: "Show earlier messages" brings one page more, and nothing is lost as new ones come.
import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import { POLL_MS } from "./watches.ts";

const settle = async (): Promise<void> => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

/** A chat of `n` messages on the real provider, answered as the server does: the newest `limit` before a number. */
async function long(n: number) {
  const row = (i: number) => ({ messageId: "m" + i, threadSeq: i, author: { kind: "agent", id: "agt_a" }, kind: "agent", body: "Word number " + i + ".", blocks: [], createdAt: i, depth: 0, attachments: [], reactions: [], pinned: false });
  const rows = Array.from({ length: n }, (_, i) => row(i + 1));
  const client = {
    session: { read: (k: string) => (k === "me" ? { id: "usr_me", name: "Me" } : k === "principals" ? [] : {}), subscribe: () => () => undefined },
    call: async (cap: string, i: { before?: number; limit: number }) => {
      if (cap === "threads.list") return { threads: [{ threadId: "th_c", kind: "chat", title: "Fee", agents: [], members: [], createdAt: 1 }] };
      if (cap === "engine.live_turns") return { turns: [] };
      if (cap !== "chat.messages.list") throw new Error("unexpected " + cap);
      const till = rows.filter((r) => i.before === undefined || r.threadSeq < i.before);
      return { messages: till.slice(-i.limit), hasMore: till.length > i.limit };
    },
  } as unknown as LiveClient;
  const clock = createTestClock();
  const room = createRoom({ view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} }, () => {});
  await room.ready;
  await settle();
  const shown = (): number[] => [...JSON.stringify(room.tree()).matchAll(/Word number (\d+)\./g)].map((m) => Number(m[1])).filter((x, i, all) => all.indexOf(x) === i);
  const button = (): boolean => JSON.stringify(room.tree()).includes("Show earlier messages");
  const add = async (k: number): Promise<void> => {
    for (let j = 0; j < k; j++) rows.push(row(rows.length + 1));
    clock.advance(POLL_MS);
    await settle();
  };
  return { room, shown, button, add };
}
const from = (a: number, b: number): number[] => Array.from({ length: b - a + 1 }, (_, i) => a + i);

test("a chat longer than one read can be read back to its beginning", async () => {
  const { room, shown, button } = await long(500);
  assert.deepEqual(shown(), from(421, 500));
  assert.ok(button());
  await Promise.all([room.act("earlier"), room.act("earlier")]);
  assert.deepEqual(shown(), from(221, 500), "two quick presses are one page");
  await room.act("earlier");
  await room.act("earlier");
  assert.deepEqual(shown(), from(1, 500));
  assert.equal(button(), false);
});

test("messages that arrive meanwhile leave no hole, and the chat is not read whole for one of them", async () => {
  const { room, shown, add, button } = await long(900);
  await room.act("earlier");
  await add(3);
  assert.deepEqual(shown(), from(621, 903));
  assert.ok(button());
});

test("a short chat offers nothing older", async () => {
  assert.equal((await long(12)).button(), false);
});
