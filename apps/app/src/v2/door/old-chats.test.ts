// What the app gives the welcome to find old chats with: nothing in a browser, and a note that is one person's own.
import test from "node:test";
import assert from "node:assert/strict";
import { dropUnsent } from "../../shell/session/unsent-box.ts";
import { oldChats } from "./old-chats.ts";

const importer = { apps: async () => [], discover: async () => [], unreadable: async () => [], preview: async () => ({}) } as never;
function device() {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
}

test("a browser has no old chats to offer, the Mac app does", () => {
  assert.equal(oldChats(device(), "s1", () => "p1"), null);
  assert.ok(oldChats(device(), "s1", () => "p1", importer));
});

test("how far the chats came is kept for the person who pressed, and goes when they sign out", () => {
  const store = device();
  let me: string | undefined;
  const mine = oldChats(store, "s1", () => me, importer)!;
  assert.equal(mine.keep!(), null, "nobody is signed in yet");
  me = "p1";
  mine.keep!()!.setItem("vyre.chats", "far");
  assert.equal(mine.keep!()!.getItem("vyre.chats"), "far");
  dropUnsent(store, "s1");
  assert.equal(mine.keep!()!.getItem("vyre.chats"), null);
  mine.keep!()!.setItem("vyre.chats", "far");
  assert.equal(oldChats(store, "s1", () => "p2", importer)!.keep!()!.getItem("vyre.chats"), null, "another person does not go on with it");
});
