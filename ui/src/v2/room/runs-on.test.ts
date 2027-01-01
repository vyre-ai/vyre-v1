// "Runs on" under the message box: the name is a button, the menu lists the computers, and a chat that can not be moved says why.
import test from "node:test";
import assert from "node:assert/strict";
import type { VNode } from "./vnode.ts";
import { findAll, hasCls, textOf } from "./vnode.ts";
import { boot, q, settle } from "./test-boot.ts";

type Room = Awaited<ReturnType<typeof boot>>["room"];
const line = (r: Room): string => textOf(q(r, "rm-runs")[0] as VNode);
const rows = (r: Room): VNode[] => findAll(q(r, "runs")[0] as VNode, (n) => hasCls(n, "opt"));

test("an agent's own chat: the computers are listed, one that is off cannot be picked, and a press moves the chat", async () => {
  const { room } = await boot({ id: "c:v3" });
  await settle();
  assert.equal(line(room), "Runs on Studio");
  await room.act("pop", { kind: "runs" });
  assert.deepEqual(rows(room).map((n) => textOf(n)), ["AutomaticNow: Studio", "StudioYour computer", "MacBook AirYour computer \u00b7 Off", "The Space"]);
  assert.deepEqual(rows(room).map((n) => n.attrs?.["aria-checked"]), ["true", "false", "false", "false"]);
  assert.deepEqual(rows(room).map((n) => n.attrs?.["disabled"] !== undefined), [false, false, true, false]);
  await room.act("choose", { ...rows(room)[3]!.data } as Record<string, string>);
  await settle();
  assert.equal(room.state.pop, null);
  assert.equal(line(room), "Runs on the Space");
  await room.act("pop", { kind: "runs" });
  assert.deepEqual(rows(room).map((n) => n.attrs?.["aria-checked"]), ["false", "false", "false", "true"]);
  await room.act("choose", { ...rows(room)[0]!.data } as Record<string, string>);
  await settle();
  assert.equal(line(room), "Runs on Studio");
});

test("a chat with other people has no choice, and the menu says why", async () => {
  const { room } = await boot();
  await settle();
  await room.act("pop", { kind: "runs" });
  assert.equal(rows(room).length, 0);
  assert.equal(textOf(q(room, "runs")[0] as VNode), "Chats with other people always run on the Space.");
});

test("computers that could not be read are said, and the line keeps what is known", async () => {
  const { room } = await boot({ id: "c:v3" });
  await settle();
  room.state.places = { thread: room.state.view!.thread.id, read: null };
  room.state.pop = "runs";
  assert.match(textOf(q(room, "runs")[0] as VNode), /could not be read/);
  assert.equal(line(room), "Runs on Studio");
});
