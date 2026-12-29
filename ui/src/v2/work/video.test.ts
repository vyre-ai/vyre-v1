// The screen's side of the agent's browser from far (ticket 611): it asks for numbered frames, says how far it got, and draws what it can.
import assert from "node:assert/strict";
import test from "node:test";
import { createReader } from "./video.ts";
import type { Picture } from "./video.ts";

const frame = (kind: number, n: number, body: number[]): ArrayBuffer => {
  const b = new Uint8Array([kind, 0, 0, 0, n, ...body]);
  return b.buffer;
};
const settle = (): Promise<void> => new Promise((r) => setImmediate(r));

test("a device that cannot play video asks for numbered pictures, answers each, and draws them; an old server's pictures still show", async (t) => {
  const g = globalThis as unknown as Record<string, unknown>;
  const read: number[] = [];
  g["createImageBitmap"] = async (b: Blob) => {
    read.push(new Uint8Array(await b.arrayBuffer()).at(-1)!);
    return { close: () => undefined };
  };
  t.after(() => void delete g["createImageBitmap"]);
  const sent: Array<Record<string, unknown>> = [];
  const drawn: Picture[] = [];
  const reader = createReader({ send: (m) => void sent.push(m), draw: (p) => void drawn.push(p), unreadable: () => undefined });
  reader.opened();
  await settle();
  assert.deepEqual(sent, [{ t: "view", video: false, seq: 0 }]);
  reader.take(frame(0, 1, [0xff, 0xd8, 7]));
  await settle();
  assert.deepEqual(sent.at(-1), { t: "seen", n: 1, seq: 0 });
  // a JPEG with no number in front, from a server that was not updated
  reader.take(new Uint8Array([0xff, 0xd8, 9]).buffer);
  await settle();
  await settle();
  assert.deepEqual(read, [7, 9]);
  assert.equal(drawn.length, 2);
  assert.equal(sent.length, 2, "an old picture is not answered");
  reader.close();
});
