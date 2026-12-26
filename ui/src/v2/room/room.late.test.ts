// A slow connection: what comes back for the chat you left does not take the place of the chat you opened since.
import test from "node:test";
import assert from "node:assert/strict";
import { createSampleData } from "./sample.ts";
import { boot, settle } from "./test-boot.ts";

/** A room open on one chat, where the named read or action waits until it is let go. */
async function slow(name: string) {
  const sample = createSampleData();
  let on = false;
  const held: (() => void)[] = [];
  const wait = (n: string): Promise<void> => (on && n === name ? new Promise((r) => held.push(r)) : Promise.resolve());
  const data = {
    ...sample.data,
    get: (n: string, i?: Record<string, unknown>) => wait(n).then(() => (n === "chatmenu.chat" ? { threadId: i?.["threadId"], title: "A chat", members: [] } : sample.data.get(n, i))),
    act: (n: string, i?: Record<string, unknown>) => wait(n).then(() => (n.startsWith("chatmenu.") ? { ok: true } : sample.data.act(n, i))),
  };
  const { room } = await boot({ data });
  const [one, two] = room.state.threads.filter((t) => t.status !== "done").map((t) => t.id);
  assert.ok(one && two, "two chats to go between");
  await room.act("thread", { id: one });
  await settle();
  return {
    room,
    one,
    two,
    here: () => room.state.view?.thread.id,
    hold: () => void (on = true),
    arrive: async () => {
      on = false;
      assert.ok(held.length, `${name} was asked for`);
      for (const f of held.splice(0)) f();
      await settle();
    },
  };
}

test("Try again, then another chat: the first chat does not come back over it", async () => {
  const w = await slow("room.retry");
  w.hold();
  void w.room.act("retry", { turn: "trn_1" });
  await settle();
  await w.room.act("thread", { id: w.two });
  await settle();
  assert.equal(w.here(), w.two);
  await w.arrive();
  assert.equal(w.here(), w.two);
});

test("New thread, then another chat: the new one does not open over it", async () => {
  const w = await slow("room.thread.new");
  w.hold();
  void w.room.act("thread-new");
  await settle();
  await w.room.act("thread", { id: w.two });
  await w.arrive();
  assert.equal(w.here(), w.two);
});

test("New thread opens when you wait for it", async () => {
  const w = await slow("room.thread.new");
  w.hold();
  void w.room.act("thread-new");
  await settle();
  await w.arrive();
  assert.ok(w.here() && w.here() !== w.one);
});

test("a chat put away, then another pressed: that one stays, and not the one the list would have picked", async () => {
  const w = await slow("room.threads");
  const third = w.room.state.threads.map((t) => t.id).find((id) => id !== w.one && id !== w.two);
  assert.ok(third, "a third chat");
  await w.room.act("cmopen");
  await settle();
  await w.room.act("cmact", { k: "archive" });
  await settle();
  await w.room.act("cmyes");
  await settle();
  assert.equal(w.room.state.chat?.done?.closes, true, "it is put away");
  w.hold();
  void w.room.act("thread", { id: third });
  await settle();
  assert.equal(w.here(), third);
  await w.arrive();
  assert.equal(w.here(), third);
});
