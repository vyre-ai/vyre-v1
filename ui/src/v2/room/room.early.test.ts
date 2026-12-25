// Pressed before the chat is there: the press is kept, and done when the chat is.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoom } from "./room.ts";
import { createSampleData } from "./sample.ts";
import { createTestClock } from "../clock.ts";
import { settle } from "./test-boot.ts";
import type { SurfaceCtx } from "../surface.ts";

function held(drafts?: Map<string, string>) {
  const sample = createSampleData();
  let answer: () => void = () => undefined;
  const wait = new Promise<void>((r) => (answer = r));
  const sent: string[] = [];
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    get: async (name, input) => (await wait, sample.data.get(name, input)),
    act: async (name, input) => {
      if (name === "room.send") sent.push((input as { text: string }).text);
      return sample.data.act(name, input);
    },
  };
  const clock = createTestClock();
  const room = createRoom({ view: "room", id: "calls", theme: "light", data, now: clock.now, later: clock.later, onAction: () => undefined, onOpen: () => undefined, ...(drafts ? { drafts } : {}) }, () => undefined);
  room.setWidth(1440);
  const open = async (): Promise<void> => {
    answer();
    await room.ready;
    await settle();
  };
  return { room, sent, open };
}

test("Enter before the chat is there sends the words once it is", async () => {
  const { room, sent, open } = held();
  room.input("field", "are the numbers in?");
  assert.equal(room.key("field", "Enter"), true);
  assert.deepEqual(sent, []);
  await open();
  assert.deepEqual(sent, ["are the numbers in?"]);
  assert.equal(room.state.draft, "");
  room.destroy();
});

test("what is typed after that Enter stays in the box", async () => {
  const { room, sent, open } = held();
  room.input("field", "first");
  room.key("field", "Enter");
  room.input("field", "first and then this");
  await open();
  assert.deepEqual(sent, ["first"]);
  assert.equal(room.state.draft, "and then this");
  room.destroy();
});

test("words changed after that Enter are not sent", async () => {
  const { room, sent, open } = held();
  room.input("field", "send the draft");
  room.key("field", "Enter");
  room.input("field", "hold the draft");
  await open();
  assert.deepEqual(sent, []);
  assert.equal(room.state.draft, "hold the draft");
  room.destroy();
});

test("a menu pressed before the chat is there opens once it is", async () => {
  const { room, open } = held();
  await room.act("pop", { kind: "model" });
  await open();
  assert.ok(room.state.pop, "the menu is open");
  room.destroy();
});

test("a menu pressed twice early leaves it closed", async () => {
  const { room, open } = held();
  await room.act("pop", { kind: "model" });
  await room.act("pop", { kind: "model" });
  await open();
  assert.equal(room.state.pop, null);
  room.destroy();
});

test("the plus pressed before the chat is there says why no file window opened", async () => {
  const { room, open } = held();
  await room.act("attach");
  assert.equal(room.state.notice, "The chat is still opening.");
  await open();
  assert.equal(room.state.notice, null);
  room.destroy();
});

test("early words are kept beside words already waiting in that chat", async () => {
  const first = held();
  await first.open();
  const thread = first.room.state.view!.thread.id;
  first.room.destroy();
  const { room, sent, open } = held(new Map([[thread, "from before"]]));
  room.input("field", "typed early");
  await open();
  assert.equal(room.state.draft, "typed early from before");
  assert.deepEqual(sent, []);
  room.destroy();
});

test("a new chat asked for early takes the words typed for it", async () => {
  const { room, sent, open } = held();
  await room.act("thread-new");
  room.input("field", "a fresh question");
  const before = held();
  await before.open();
  const main = before.room.state.view!.thread.id;
  before.room.destroy();
  await open();
  assert.notEqual(room.state.view!.thread.id, main, "a new chat is open");
  assert.equal(room.state.draft, "a fresh question");
  assert.deepEqual(sent, []);
  room.destroy();
});
