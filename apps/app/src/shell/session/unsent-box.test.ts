// Words still on their way are one person's: nobody else who uses this device sees or sends them, and signing out empties them.
import assert from "node:assert/strict";
import test from "node:test";
import { doom, doomed, keep, keepIn, resend, spare, takeOld } from "../../../../../ui/src/v2/outbox.ts";
import { clearStored, writeStored } from "./stored.ts";
import { unsentBox, waitingDeletes } from "./unsent-box.ts";

const device = () => {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const words = (d: ReturnType<typeof device>): boolean => [...d.m.values()].some((v) => v.includes("Call them"));

test("each person reads their own, per Space, and another person signing in removes it", () => {
  const d = device();
  unsentBox(d, "spc_1", "usr_a")!.setItem("x", "Call them");
  assert.equal(unsentBox(d, "spc_1", "usr_a")!.getItem("x"), "Call them");
  assert.equal(unsentBox(d, "spc_2", "usr_b")!.getItem("x"), null);
  assert.equal(words(d), true);
  assert.equal(unsentBox(d, "spc_1", "usr_b")!.getItem("x"), null);
  assert.equal(words(d), false);
});

test("signing out removes them", () => {
  const d = device();
  writeStored({ baseUrl: "http://s", token: "t", personId: "usr_a", marker: "m", def: { spaceId: "spc_1", name: "A" } as never }, d);
  unsentBox(d, "spc_1", "usr_a")!.setItem("x", "Call them");
  clearStored(d);
  assert.equal(words(d), false);
});

test("a browser with no storage says it cannot keep", () => assert.equal(unsentBox(undefined, "spc_1", "usr_a"), null));

const MINE = { key: "k1", me: "usr_a", thread: "thr_1", text: "Call them", at: 1000, held: true };
const GONE = { me: "usr_a", thread: "thr_1", id: "msg_1" };

test("a delete that waits for Undo and words that were not sent do not touch each other, also when the page is opened again", () => {
  const d = device();
  const open = (): void => keepIn(unsentBox(d, "spc_1", "usr_a"));
  open();
  keep(MINE);
  assert.deepEqual(doomed("usr_a"), [], "words are not a delete");
  doom(GONE);
  open();
  assert.deepEqual(doomed("usr_a"), [GONE]);
  spare("msg_1");
  open();
  assert.deepEqual(doomed("usr_a"), []);
  assert.deepEqual(takeOld("thr_1", "usr_a", 2000), ["Call them"]);
  keepIn(null);
});

test("a device where the two were once kept in one list: the words are still there, and still sent", async () => {
  const d = device();
  const old = JSON.stringify([GONE, { ...MINE, held: undefined }]);
  d.setItem("vyre.unsent.spc_1", JSON.stringify({ person: "usr_a", words: old }));
  keepIn(unsentBox(d, "spc_1", "usr_a"));
  const sent: string[] = [];
  await resend("usr_a", 2000, async (e) => (sent.push(e.text), true));
  assert.deepEqual(sent, ["Call them"]);
  keepIn(null);
});

test("a waiting delete is one person's too: another person signing in, and signing out, remove it", () => {
  const d = device();
  const wait = (): void => (keepIn(unsentBox(d, "spc_1", "usr_a")), void doom(GONE));
  const there = (): boolean => [...d.m.values()].some((v) => v.includes("msg_1"));
  wait();
  assert.equal(there(), true);
  unsentBox(d, "spc_1", "usr_b");
  assert.equal(there(), false);
  writeStored({ baseUrl: "http://s", token: "t", personId: "usr_a", marker: "m", def: { spaceId: "spc_1", name: "A" } as never }, d);
  wait();
  clearStored(d);
  assert.equal(there(), false);
  keepIn(null);
});

test("the deletes that wait for Undo are read for sign-out, for this person only", () => {
  const held = new Map<string, string>();
  const store = { getItem: (k: string) => held.get(k) ?? null, setItem: (k: string, v: string) => void held.set(k, v), removeItem: (k: string) => void held.delete(k) };
  unsentBox(store, "spc", "per_a")?.setItem("vyre.deleting", JSON.stringify([{ me: "per_a", thread: "t1", id: "m1" }, { me: "per_a", text: "words" }]));
  assert.deepEqual(waitingDeletes(store, "spc", "per_a"), [{ threadId: "t1", messageId: "m1" }]);
  assert.deepEqual(waitingDeletes(store, "spc", "per_b"), []);
});
