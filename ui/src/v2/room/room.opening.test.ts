// The first opening of a project: the frame, the list at the side and the message box are there before anything is read, and typing is not lost.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoom } from "./room.ts";
import { createSampleData } from "./sample.ts";
import { createTestClock } from "../clock.ts";
import { findAll, hasCls, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import { settle } from "./test-boot.ts";
import type { SurfaceCtx } from "../surface.ts";

test("before anything is read the list and the message box are there, and what is typed is kept", async () => {
  const sample = createSampleData();
  let answer: () => void = () => undefined;
  const held = new Promise<void>((r) => (answer = r));
  const data: SurfaceCtx["data"] = { ...sample.data, get: async (name, input) => (await held, sample.data.get(name, input)) };
  const clock = createTestClock();
  const room = createRoom({ view: "room", id: "calls", theme: "light", data, now: clock.now, later: clock.later, onAction: () => undefined, onOpen: () => undefined }, () => undefined);
  room.setWidth(1440);
  const has = (cls: string): VNode[] => findAll(room.tree(), (v) => hasCls(v, cls));
  assert.equal(has("rm-comp").length, 1, "the message box");
  assert.equal(has("rm-side").length, 1, "the list at the side");
  assert.ok(!textOf(room.tree()).includes("No open threads"), "not called empty before it was read");
  room.input("field", "are the numbers in?");
  await room.act("send");
  assert.equal(room.state.draft, "are the numbers in?\n", "kept, with a new line for what comes next");
  assert.ok(textOf(room.tree()).includes("The chat is still opening."));
  for (const press of ["pop", "thread-new"]) {
    room.input("field", "are the numbers in?");
    await room.act(press);
    assert.ok(textOf(room.tree()).includes("The chat is still opening."), press + " says why nothing opened");
  }
  // rewritten after the press, so nothing goes by itself
  room.input("field", "and the costs?");
  answer();
  await room.ready;
  await settle();
  assert.equal(room.state.draft, "and the costs?");
  assert.ok(room.state.view, "the messages followed");
  assert.ok(!textOf(room.tree()).includes("The chat is still opening."), "the line goes once the chat is there");
  room.destroy();
});

test("a first read that fails is said, and nothing goes on claiming to open", async () => {
  const sample = createSampleData();
  const data: SurfaceCtx["data"] = { ...sample.data, get: async () => Promise.reject(new Error("no line")) };
  const clock = createTestClock();
  const room = createRoom({ view: "room", id: "calls", theme: "light", data, now: clock.now, later: clock.later, onAction: () => undefined, onOpen: () => undefined }, () => undefined);
  await assert.rejects(room.ready, /no line/);
  assert.equal(room.state.opening, false);
  assert.ok(textOf(room.tree()).includes("This did not open."));
});
