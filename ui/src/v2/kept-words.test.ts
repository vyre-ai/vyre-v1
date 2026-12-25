// Words typed and not sent are there again after a reload, and only for the person who typed them.
import assert from "node:assert/strict";
import test from "node:test";
import { keepDraftsIn, keptWords } from "./kept-words.ts";
import { boot, settle } from "./room/test-boot.ts";

const device = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

test("a project chat holds what was typed through a reload, and forgets it once the box is emptied", async () => {
  const store = device();
  keepDraftsIn(store);
  const first = await boot();
  first.room.input("field", "Call them on Monday");
  await settle();

  keepDraftsIn(store);
  const again = await boot();
  assert.equal(again.room.state.draft, "Call them on Monday");
  again.room.input("field", "");

  keepDraftsIn(store);
  assert.equal((await boot()).room.state.draft, "");
  keepDraftsIn(null);
});

test("a device that cannot write keeps the words on screen and says nothing false", () => {
  keepDraftsIn({ getItem: () => null, setItem: () => { throw new Error("full"); } });
  const words = keptWords("room");
  words.set("th_1", "Typed anyway");
  assert.equal(words.get("th_1"), "Typed anyway");
  keepDraftsIn(null);
});

test("two chats open side by side do not wipe each other's words", () => {
  keepDraftsIn(device());
  const left = keptWords("room");
  const right = keptWords("room");
  left.set("th_1", "For the first chat");
  right.set("th_2", "For the second chat");
  left.set("th_1", "For the first chat, longer");
  const later = keptWords("room");
  assert.deepEqual([...later].sort(), [["th_1", "For the first chat, longer"], ["th_2", "For the second chat"]]);
  right.delete("th_2");
  assert.deepEqual([...keptWords("room").keys()], ["th_1"]);
  keepDraftsIn(null);
});

test("words sent in one tab do not come back when another tab writes", () => {
  keepDraftsIn(device());
  const one = keptWords("room");
  one.set("th_1", "Send me once");
  const other = keptWords("room");
  one.delete("th_1");
  other.set("th_2", "Typed elsewhere");
  assert.deepEqual([...keptWords("room").keys()], ["th_2"]);
  keepDraftsIn(null);
});
