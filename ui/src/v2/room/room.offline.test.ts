// A chat opened while Vyre cannot be reached says that, never that the chat is not here, and it opens by itself once the line is back.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import type { SurfaceCtx } from "../surface.ts";
import { maps } from "./live.ts";
import { createRoom } from "./room.ts";
import { createSampleData } from "./sample.ts";
import { settle } from "./test-boot.ts";
import { textOf } from "./vnode.ts";
import { POLL_MS } from "./watches.ts";

const NOT_HERE = /This chat is not here/;
const LOST = /Couldn’t reach Vyre\. This chat opens when your connection is back\./;
const unreached = (): never => {
  throw new TypeError("Failed to fetch");
};

/** A chat opened alone, on the real provider, with a line that can be cut. */
async function alone(guest: boolean) {
  const line = { up: false, refused: false };
  let calls = 0;
  const thread = { threadId: "th_c", kind: "chat", title: "Fee", agents: [], members: [], createdAt: 1 };
  const client = {
    changes: { subscribe: () => () => undefined },
    session: { read: (k: string) => (k === "me" ? { id: "usr_me", name: "Gus", ...(guest ? { guest: true } : {}) } : k === "principals" ? [] : {}), subscribe: () => () => undefined },
    call: async (cap: string) => {
      calls++;
      if (!line.up) return unreached();
      if (line.refused) throw Object.assign(new Error("no"), { code: "threads.not_found" });
      if (cap === "threads.list") return { threads: [thread] };
      if (cap === "threads.get") return { thread };
      if (cap === "access.reach") return { items: [{ type: "thread", id: "th_c", level: "write" }] };
      if (cap === "chat.messages.list") return { messages: [{ messageId: "m1", threadSeq: 1, author: { kind: "user", id: "usr_me" }, kind: "user", body: "Welcome.", blocks: [], createdAt: 1, depth: 0, attachments: [], reactions: [], pinned: false }], hasMore: false };
      if (cap === "engine.live_turns") return { turns: [] };
      throw Object.assign(new Error("no " + cap), { code: "authz.denied" });
    },
  } as unknown as LiveClient;
  const clock = createTestClock();
  const ctx: SurfaceCtx = { view: "room", id: "c:th_c", theme: "light", data: createLiveProvider(client, maps, clock), now: clock.now, later: clock.later, onAction: () => {}, onOpen: () => {} };
  let paints = 0;
  const room = createRoom(ctx, () => paints++);
  await room.ready;
  const wait = async (): Promise<void> => {
    clock.advance(POLL_MS);
    await settle();
  };
  return { room, line, clock, wait, calls: () => calls, paints: () => paints, words: () => textOf(room.tree()) };
}

for (const guest of [false, true])
  test(`${guest ? "a guest" : "a member"} opens a chat while the line is down: told so, and it opens when the line is back`, async () => {
    const c = await alone(guest);
    assert.match(c.words(), LOST);
    assert.doesNotMatch(c.words(), NOT_HERE);
    const painted = c.paints();
    await c.wait();
    assert.match(c.words(), LOST, "still down");
    assert.equal(c.paints(), painted, "the same words are not read out again at every try");
    c.line.up = true;
    await c.wait();
    assert.match(c.words(), /Welcome\./);
    assert.doesNotMatch(c.words(), LOST);
    c.room.destroy();
  });

test("the line comes back and the chat is not theirs to see: that is said, and nothing asks for it any more", async () => {
  const c = await alone(true);
  c.line.up = c.line.refused = true;
  await c.wait();
  assert.match(c.words(), NOT_HERE);
  assert.doesNotMatch(c.words(), LOST);
});

test("leaving the page ends the tries", async () => {
  const c = await alone(false);
  c.room.destroy();
  const asked = c.calls();
  c.line.up = true;
  await c.wait();
  assert.equal(c.calls(), asked);
});

/** A project with several chats, whose line is cut after it was opened. */
async function project(up = true) {
  const sample = createSampleData();
  const line = { up };
  const clock = createTestClock();
  const data = { ...sample.data, get: ((n: string, i: unknown) => (line.up ? sample.data.get(n, i as never) : Promise.reject(Object.assign(new Error("x"), { code: "network", sentence: "x" })))) as typeof sample.data.get };
  const actions: Array<Record<string, unknown>> = [];
  const room = createRoom({ view: "room", id: "calls", theme: "light", data, now: clock.now, later: clock.later, onAction: (a) => void actions.push(a), onOpen: () => {} }, () => {});
  await room.ready;
  const other = room.state.threads.filter((t) => t.id !== room.state.view?.thread.id).map((t) => t.id);
  const wait = async (): Promise<void> => {
    clock.advance(POLL_MS);
    await settle();
  };
  return { room, line, wait, other, actions, words: () => textOf(room.tree()) };
}

test("another chat of the project pressed while the line is down opens by itself later, with the words typed for it", async () => {
  const c = await project();
  c.line.up = false;
  await c.room.act("thread", { id: c.other[0] as string });
  assert.match(c.words(), LOST);
  c.room.input("field", "and the invoice");
  c.line.up = true;
  await c.wait();
  assert.equal(c.room.state.view?.thread.id, c.other[0]);
  assert.equal(c.room.state.draft, "and the invoice");
  assert.doesNotMatch(c.words(), LOST);
});

test("only the chat pressed last opens when the line is back", async () => {
  const c = await project();
  c.line.up = false;
  await c.room.act("thread", { id: c.other[0] as string });
  await c.room.act("thread", { id: c.other[1] as string });
  c.line.up = true;
  await c.wait();
  await c.wait();
  assert.equal(c.room.state.view?.thread.id, c.other[1]);
});

test("a chat opened by a link while the line is down opens by itself later; back at the first one before that, the first opens", async () => {
  for (const back of [false, true]) {
    const c = await project();
    const first = c.room.state.view!.thread.id;
    c.line.up = false;
    c.room.setCtx({ view: c.other[0] as string });
    await settle();
    assert.match(c.words(), LOST);
    if (back) c.room.setCtx({ view: first });
    await settle();
    c.line.up = true;
    await c.wait();
    await c.wait();
    assert.equal(c.room.state.view?.thread.id, back ? first : c.other[0]);
    assert.doesNotMatch(c.words(), LOST);
    c.room.input("field", "hello");
    void c.room.act("send");
    await settle();
    assert.equal(c.room.state.draft, "", "it was sent, not held back");
  }
});

test("the first read did not come through and a link leads to another chat: that one opens, with its people and the other chats", async () => {
  const to = (await project()).other[0] as string;
  const c = await project(false);
  assert.match(c.words(), LOST);
  c.room.setCtx({ view: to });
  await settle();
  c.line.up = true;
  await c.wait();
  await c.wait();
  assert.equal(c.room.state.view?.thread.id, to);
  assert.ok(c.room.state.people.size > 0 && c.room.state.threads.length > 1);
  assert.equal(c.room.state.opening, false);
});

test("a link to the chat of last time brings it back after the person went to another one inside the room", async () => {
  const c = await project();
  const first = c.room.state.view!.thread.id;
  c.room.setCtx({ view: first });
  await settle();
  await c.room.act("thread", { id: c.other[0] as string });
  assert.equal(c.room.state.view?.thread.id, c.other[0]);
  c.room.setCtx({ view: first });
  await settle();
  assert.equal(c.room.state.view?.thread.id, first);
});

test("going to another thread of the project is said at once, with whether it is the main chat; the first draw says nothing", async () => {
  const c = await project();
  const first = c.room.state.view!.thread.id;
  const went = () => c.actions.filter((a) => a["type"] === "went");
  assert.deepEqual(went(), []);
  await c.room.act("thread", { id: c.other[0] as string });
  await c.room.act("thread", { id: first });
  assert.deepEqual(went().map((a) => a["id"]), [c.other[0], first]);
  assert.equal(went()[0]!["main"], false);
});
