import { test } from "node:test";
import assert from "node:assert/strict";
import { deliver, onSaying } from "../outbox.ts";
import { textOf } from "./vnode.ts";
import { boot, settle } from "./test-boot.ts";

test("words are told of as they set off, before the server is asked", async () => {
  const seen: string[] = [];
  const off = onSaying((e) => void seen.push(e.text));
  let release!: () => void;
  const going = deliver({ key: "k1", me: "p1", thread: "thr_1", text: "And the spring orders", at: 1 }, () => new Promise<boolean>((r) => (release = () => r(true))));
  assert.deepEqual(seen, ["And the spring orders"]);
  release();
  await going;
  off();
});

test("words sent from the bar stay in the open chat between the server's yes and the message being read back", async () => {
  const { room } = await boot();
  const thread = room.state.view!.thread.id;
  await deliver({ key: "k2", me: room.state.me, thread, text: "Zebra crossing at noon", at: room.state.now }, async () => true);
  await settle();
  assert.match(textOf(room.tree()), /Zebra crossing at noon/);
});

test("words sent before the chat's window opened stay when its saved messages are drawn and they are not among them yet", async () => {
  const { room } = await boot();
  const thread = room.state.view!.thread.id;
  await deliver({ key: "k3", me: room.state.me, thread, text: "Otter count at dawn", at: room.state.now, from: "" }, async () => true);
  const next = await boot({ id: "c:" + thread });
  await settle();
  assert.equal(next.room.state.view?.thread.id, thread);
  assert.match(textOf(next.room.tree()), /Otter count at dawn/);
});
