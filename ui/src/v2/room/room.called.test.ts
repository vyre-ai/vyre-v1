// Calling somebody by name in the new chat: what is typed with @ goes out as who was called, so they hear about it and an agent answers.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import type { SurfaceCtx } from "../surface.ts";

const NOW = 1797498000000;
const PEOPLE = [
  { id: "agt_mine", name: "Anna’s Assistant", kind: "agent" },
  { id: "agt_bens", name: "Ben’s Assistant", kind: "agent", private: true },
  { id: "agt_mira", name: "Mira", kind: "agent" },
  { id: "usr_ben", name: "Ben Okafor", kind: "person" },
];

let myName = "Anna Reyes";
async function sent(text: string): Promise<unknown> {
  const posts: Record<string, unknown>[] = [];
  const answers: Record<string, unknown> = {
    "threads.list": { threads: [{ threadId: "th_c", kind: "channel", agents: [], createdAt: NOW, title: "general" }] },
    "threads.get": { thread: { threadId: "th_c", kind: "channel", agents: [], createdAt: NOW, title: "general" } },
    "chat.messages.list": { messages: [], hasMore: false },
    "threads.mark_read": { unread: 0 },
  };
  const client: LiveClient = {
    session: { read: (k) => (k === "me" ? { id: "usr_anna", name: myName } : k === "principals" ? [...PEOPLE, { id: "usr_anna", name: "Anna Reyes", kind: "person" }] : {}), subscribe: () => () => {} },
    call: (cap, input) => {
      if (cap === "chat.post") posts.push(input as Record<string, unknown>);
      if (cap === "chat.post") return Promise.resolve({ message: { messageId: "m1" } });
      return cap in answers ? Promise.resolve(answers[cap]) : Promise.reject(new Error("unexpected " + cap));
    },
  };
  const clock = createTestClock(NOW);
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  const room = createRoom(ctx, () => {});
  room.setWidth(1200);
  await room.ready;
  room.say(text);
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  assert.equal(posts.length, 1);
  return posts[0]?.["mentions"];
}

const agent = (id: string) => ({ kind: "agent", id });
const ben = { kind: "person", id: "usr_ben" };

test("a colleague and an agent typed with @ are sent as called", async () => {
  assert.deepEqual(await sent("@Ben can you look? @Mira too"), [ben, agent("agt_mira")]);
});
test("your own Assistant answers to @Assistant and to its whole name, and to no one else's", async () => {
  assert.deepEqual(await sent("@Assistant sum this up"), [agent("agt_mine")]);
  assert.deepEqual(await sent("@assistant, please"), [agent("agt_mine")]);
  assert.deepEqual(await sent("@Anna's Assistant sum this up"), [agent("agt_mine")]);
  assert.deepEqual(await sent("@Anna’s Assistant sum this up"), [agent("agt_mine")]);
});
test("your own Assistant is found when your name is written small", async () => {
  myName = "anna";
  assert.deepEqual(await sent("@Assistant sum this up"), [agent("agt_mine")]);
  myName = "Anna Reyes";
});
test("the longest name wins, so an Assistant's name never calls the person it is named after", async () => {
  assert.deepEqual(await sent("@Ben's idea is good"), [ben]);
  assert.deepEqual(await sent("@Ben Okafor hello"), [ben]);
});
test("somebody else's own Assistant is never called, and words with no name call nobody", async () => {
  assert.equal(await sent("@Ben's Assistant hello"), undefined);
  assert.equal(await sent("@Ben’s Assistant hello"), undefined);
  assert.equal(await sent("mail ben@example.com about the price"), undefined);
});
