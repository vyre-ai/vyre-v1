import test from "node:test";
import assert from "node:assert/strict";
import { toBase64 } from "../../../lib/speech.ts";
import { createReader } from "./read-aloud.ts";

const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

/** A reader over a speaker that holds what it is given until the test lets it end. */
function rig(parts = 3, fail?: string) {
  const asked: number[] = [];
  const said: string[] = [];
  const now: (string | undefined)[] = [];
  const waits: (() => void)[] = [];
  let queued = 0;
  const reader = createReader({
    async part(i) {
      asked.push(i.part);
      if (fail) throw Object.assign(new Error("no"), { sentence: fail });
      return { part: i.part, parts, audio: toBase64(new Uint8Array(64_000)), cut: false };
    },
    out: { play: () => { queued++; }, cut: () => { queued = 0; }, playing: () => queued, close: async () => undefined },
    later: (_ms, fn) => waits.push(fn),
    changed: (id) => now.push(id),
    failed: (s) => said.push(s),
  });
  /** The speaker plays down to `left` frames. */
  const play = async (left: number): Promise<void> => { queued = left; for (const w of waits.splice(0)) w(); await settle(); };
  return { reader, asked, said, now, play, queued: () => queued };
}
const msg = { threadId: "thr_a", messageId: "msg_1", seq: 4 };

test("the next sentence is asked for only when this one is nearly played, and the icon rests when all of it has sounded", async () => {
  const r = rig(2);
  r.reader.press(msg);
  await settle();
  assert.deepEqual(r.asked, [0]);
  await r.play(10);
  assert.deepEqual(r.asked, [0, 1]);
  await r.play(10);
  assert.equal(r.now.at(-1), "msg_1", "still sounding");
  await r.play(0);
  assert.equal(r.now.at(-1), undefined);
});

test("a second press stops the sound and asks for nothing more", async () => {
  const r = rig();
  r.reader.press(msg);
  await settle();
  r.reader.press(msg);
  await r.play(0);
  assert.deepEqual(r.asked, [0]);
  assert.equal(r.queued(), 0);
  assert.equal(r.now.at(-1), undefined);
});

test("a refusal is said in the server's words and the icon rests", async () => {
  const r = rig(3, "The Space has used its AI budget for this month.");
  r.reader.press(msg);
  await settle();
  assert.deepEqual(r.said, ["The Space has used its AI budget for this month."]);
  assert.equal(r.now.at(-1), undefined);
});
