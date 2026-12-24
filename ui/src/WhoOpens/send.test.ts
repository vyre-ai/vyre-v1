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
  return { waiting, taken, send, settle };
};

test("four quick presses: one at a time, and the server ends on the last one", async () => {
  const s = server();
  const shown: Array<[string, boolean]> = [];
  const q = lastPressWins<string>();
  for (const v of ["added", "space", "added", "space"]) q.set("r", v, "space", s.send, (x, saving) => shown.push([x, saving]));
  q.set("r", "added", "space", s.send, (x, saving) => shown.push([x, saving]));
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
  q.set("r", "added", "space", s.send, () => {});
  q.set("r", "space", "added", s.send, () => {});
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
  q.set("r", "added", "space", s.send, (...a) => (last = a));
  s.waiting[0]!.no();
  await s.settle();
  assert.deepEqual(last, ["space", false, true]);
});
