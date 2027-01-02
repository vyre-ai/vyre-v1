// The agent's browser from far (ticket 611): what one viewer is sent. A viewer that asks gets numbered frames, only a few ahead of what it saw, as video when it can play it.
import assert from "node:assert/strict";
import test from "node:test";
import { AHEAD, AHEAD_BYTES, createFeed, KIND, MAX_ENCODERS, VIEW_ASKS } from "../../../images/space-browser/browserd/feed.ts";
import { ivfReader, jpegSize } from "../../../images/space-browser/browserd/video.ts";
import type { Chunk, StartEncoder } from "../../../images/space-browser/browserd/video.ts";

/** A JPEG as far as its size goes, with `tag` to tell two apart. */
const jpeg = (tag: number, width = 1280, height = 800): Buffer => {
  const b = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 8, 8, 0, 0, 0, 0, tag]);
  b.writeUInt16BE(height, 7);
  b.writeUInt16BE(width, 9);
  return b;
};
const read = (b: Buffer) => ({ kind: b[0]!, n: b.readUInt32BE(1), tag: b[b.length - 1]! });

/** An encoder that answers at once, one frame for one picture, the first a key frame. */
function fake() {
  const made: Array<{ pushed: number[]; closed: boolean; fail(): void }> = [];
  const start: StartEncoder = (_size, onChunk, onFail) => {
    const me = { pushed: [] as number[], closed: false, fail: onFail };
    made.push(me);
    return {
      push(j) {
        me.pushed.push(j[j.length - 1]!);
        onChunk({ key: me.pushed.length === 1, data: Buffer.from([j[j.length - 1]!]) });
      },
      close: () => void (me.closed = true),
    };
  };
  return { made, start };
}

test("a viewer that says nothing gets every picture as it is, as before", () => {
  const out: Buffer[] = [];
  const feed = createFeed((b) => out.push(b), fake().start);
  for (let i = 1; i <= AHEAD * 3; i++) feed.picture(jpeg(i));
  assert.equal(out.length, AHEAD * 3);
  assert.deepEqual(out[0], jpeg(1));
  feed.close();
});

test("on a slow line only a few frames are on their way, and what follows is the newest picture, not the old ones", () => {
  const out: Buffer[] = [];
  const feed = createFeed((b) => out.push(b), null);
  feed.view(false);
  for (let i = 1; i <= 100; i++) feed.picture(jpeg(i));
  assert.equal(out.length, AHEAD, "never more than a few ahead of what was seen");
  feed.seen(AHEAD);
  assert.deepEqual(read(out.at(-1)!), { kind: KIND.jpeg, n: AHEAD + 1, tag: 100 });
  assert.equal(out.length, AHEAD + 1, "the pictures in between are never sent");
  feed.close();
});

test("heavy pictures are held back by their weight, so a thin line does not fill with seconds of them", () => {
  const out: Buffer[] = [];
  const feed = createFeed((b) => out.push(b), null);
  feed.view(false);
  const heavy = (i: number): Buffer => Buffer.concat([jpeg(0), Buffer.alloc(AHEAD_BYTES), Buffer.from([i])]);
  for (let i = 1; i <= 20; i++) feed.picture(heavy(i));
  assert.equal(out.length, 1, "one always goes, and no second one behind it");
  feed.seen(1);
  assert.equal(out.length, 2);
  assert.equal(read(out[1]!).tag, 20);
  feed.close();
});

test("a viewer that can play it gets video: a key frame first, then frames that build on it, and a passed-over picture is never encoded", () => {
  const out: Buffer[] = [];
  const f = fake();
  const feed = createFeed((b) => out.push(b), f.start);
  feed.view(true);
  for (let i = 1; i <= 50; i++) feed.picture(jpeg(i));
  assert.deepEqual(out.map((b) => read(b).kind), [KIND.key, ...Array(AHEAD - 1).fill(KIND.delta)]);
  feed.seen(AHEAD);
  assert.deepEqual(f.made[0]!.pushed, [...Array(AHEAD).keys()].map((i) => i + 1).concat(50));
  // a number from the future or the past frees nothing
  for (const n of [999, 1, -1, 2.5]) feed.seen(n);
  assert.equal(out.length, AHEAD + 1);
  feed.close();
  assert.equal(f.made[0]!.closed, true, "the encoder ends with the view");
});

test("a page of another size starts the video again with a key frame", () => {
  const out: Buffer[] = [];
  const f = fake();
  const feed = createFeed((b) => out.push(b), f.start);
  feed.view(true);
  feed.picture(jpeg(1));
  feed.picture(jpeg(2, 800, 600));
  assert.deepEqual(out.map((b) => read(b).kind), [KIND.key, KIND.key]);
  assert.equal(f.made[0]!.closed, true);
  feed.close();
});

test("when the video program cannot run, the viewer gets pictures and the view goes on", () => {
  const out: Buffer[] = [];
  const f = fake();
  const feed = createFeed((b) => out.push(b), f.start);
  feed.view(true);
  feed.picture(jpeg(1));
  f.made[0]!.fail();
  feed.picture(jpeg(2));
  assert.deepEqual(out.map((b) => read(b).kind), [KIND.key, KIND.jpeg, KIND.jpeg]);
  assert.equal(f.made.length, 1, "it is not started again for this viewer");
  feed.close();
});

test("only a few encoders run at once; the next viewer gets pictures, and a place comes free when a view closes", () => {
  const f = fake();
  const kinds: number[] = [];
  const open = (): ReturnType<typeof createFeed> => {
    const feed = createFeed((b) => kinds.push(b[0]!), f.start);
    feed.view(true);
    feed.picture(jpeg(1));
    return feed;
  };
  const all = Array.from({ length: MAX_ENCODERS }, open);
  const extra = open();
  assert.equal(kinds.at(-1), KIND.jpeg);
  all[0]!.close();
  const next = open();
  assert.equal(kinds.at(-1), KIND.key);
  for (const feed of [...all, extra, next]) feed.close();
});

test("a viewer cannot start the video program over and over by asking again and again", () => {
  const f = fake();
  const feed = createFeed(() => undefined, f.start);
  feed.picture(jpeg(1));
  for (let i = 0; i < 50; i++) feed.view(true);
  assert.equal(f.made.length, VIEW_ASKS);
  feed.close();
});

test("after the page stops moving one sharp picture follows the video", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const out: Buffer[] = [];
  const feed = createFeed((b) => out.push(b), fake().start, 100);
  feed.view(true);
  const wait = async (): Promise<void> => {
    t.mock.timers.tick(100);
    await new Promise((r) => setImmediate(r));
  };
  for (let i = 1; i <= 6; i++) feed.picture(jpeg(i));
  await wait();
  assert.deepEqual(read(out.at(-1)!), { kind: KIND.jpeg, n: 7, tag: 6 });
  // one small change (a blinking cursor) is not worth another
  feed.picture(jpeg(7));
  await wait();
  assert.equal(out.at(-1)![0], KIND.delta);
  feed.close();
});

test("the video is read out of its container whatever pieces it comes in, and a picture's size out of the picture", () => {
  const ivf = (data: number[]): Buffer => {
    const head = Buffer.alloc(12);
    head.writeUInt32LE(data.length, 0);
    return Buffer.concat([head, Buffer.from(data)]);
  };
  const all = Buffer.concat([Buffer.alloc(32), ivf([0x10, 2, 3]), ivf([0x11, 5])]);
  const got: Chunk[] = [];
  const feed = ivfReader((c) => got.push(c));
  for (const byte of all) feed(Buffer.from([byte]));
  assert.deepEqual(got.map((c) => [c.key, [...c.data]]), [[true, [0x10, 2, 3]], [false, [0x11, 5]]]);
  assert.deepEqual(jpegSize(jpeg(0, 800, 600)), { width: 800, height: 600 });
  assert.equal(jpegSize(Buffer.from("not a picture")), null);
});

test("the spare copy of a picture is sent on but is not counted as a picture on its way", () => {
  const out: Buffer[] = [];
  let pushed = 0;
  // as the real one answers: each picture comes out at once, and the spare of the one before comes out ahead of it
  const start: StartEncoder = (_size, onChunk) => ({
    push: (j) => {
      if (pushed++ > 0) onChunk({ key: false, data: Buffer.from([0]), spare: true });
      onChunk({ key: pushed === 1, data: Buffer.from([j[j.length - 1]!]) });
    },
    close: () => undefined,
  });
  const feed = createFeed((b) => out.push(b), start);
  feed.view(true);
  for (let i = 1; i <= 50; i++) feed.picture(jpeg(i));
  assert.equal(out.map(read).filter((f) => f.tag !== 0).length, AHEAD, "as many new pictures on their way as without spares");
  assert.equal(out.length, AHEAD * 2 - 1, "and every spare reaches the viewer, whose video builds on it");
  feed.close();
});
