// Who can open it, pressed quickly: never two changes on the way at once, the last press is what ends up on the server, and the screen does not call it saved before it is.
import test from "node:test";
import assert from "node:assert/strict";
import { lastPressWins } from "./send.ts";

const server = () => {
  const waiting: Array<{ value: string; ok(): void; no(): void }> = [];
  const taken: string[] = [];
  const send = (value: string): Promise<void> =>
    new Promise<void>((ok, no) => {
      waiting.push({ value, ok: () => (taken.push(value), ok()), no: () => no(new Error("no")) });
    });
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  const at = { send, read: async () => taken.at(-1) ?? "space", unsure: "space" };
  return { waiting, taken, send, at, settle };
};

test("four quick presses: one at a time, and the server ends on the last one", async () => {
  const s = server();
  const shown: Array<[string, boolean]> = [];
  const q = lastPressWins<string>();
  for (const v of ["added", "space", "added", "space"]) q.set("r", v, s.at, (x, saving) => shown.push([x, saving]));
  q.set("r", "added", s.at, (x, saving) => shown.push([x, saving]));
  assert.equal(s.waiting.length, 1, "only one change is on its way");
  assert.equal(q.pending("r"), "added");
  assert.deepEqual(shown.at(-1), ["added", true], "not called saved yet");
  s.waiting[0]!.ok();
  await s.settle();
  assert.equal(s.waiting.length, 1, "nothing more: what landed is what was pressed last");
  assert.deepEqual(shown.at(-1), ["added", false]);
  assert.equal(q.pending("r"), undefined);
});

test("a press while one is on its way is sent after it", async () => {
  const s = server();
  const q = lastPressWins<string>();
  q.set("r", "added", s.at, () => {});
  q.set("r", "space", s.at, () => {});
  s.waiting[0]!.ok();
  await s.settle();
  s.waiting[1]!.ok();
  await s.settle();
  assert.deepEqual(s.taken, ["added", "space"]);
});

test("a refused change shows what the server still has", async () => {
  const s = server();
  let last: [string, boolean, boolean] | undefined;
  const q = lastPressWins<string>();
  q.set("r", "added", s.at, (...a) => (last = a));
  s.waiting[0]!.no();
  await s.settle();
  assert.deepEqual(last, ["space", false, true]);
});

test("the answer to a change is lost and the person has pressed again: the newer press is still sent", async () => {
  const s = server();
  const q = lastPressWins<string>();
  s.taken.push("added");
  q.set("r", "space", s.at, () => {});
  q.set("r", "added", s.at, () => {});
  s.taken.push("space"); // the server took it
  s.waiting[0]!.no(); // and its answer never arrived
  await s.settle();
  assert.equal(s.waiting.length, 2, "closing is sent");
  assert.equal(s.waiting[1]!.value, "added");
});

test("one lost answer: the screen shows what the server really has, and no error when it took the change", async () => {
  const s = server();
  let last: [string, boolean, boolean] | undefined;
  const q = lastPressWins<string>();
  q.set("r", "added", s.at, (...a) => (last = a));
  s.taken.push("added");
  s.waiting[0]!.no();
  await s.settle();
  assert.deepEqual(last, ["added", false, false]);
});

test("the server can not be asked either: the screen never claims closed", async () => {
  const s = server();
  let last: [string, boolean, boolean] | undefined;
  const q = lastPressWins<string>();
  q.set("r", "added", { send: s.send, read: async () => Promise.reject(new Error("gone")), unsure: "space" }, (...a) => (last = a));
  s.waiting[0]!.no();
  await s.settle();
  assert.deepEqual(last, ["space", false, true]);
});
