// A big file goes up a piece at a time: never held whole, and a cut line costs only the piece it was on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PART_BYTES, STREAM_BYTES, UPLOAD_BYTES } from "../../../lib/file-limits.ts";
import { fileBody } from "./file-body.ts";
import { dropUploads, startUploads } from "./upload-early.ts";

const size = UPLOAD_BYTES + PART_BYTES + 5;
const settle = async (): Promise<void> => {
  for (let i = 0; i < 100; i++) await new Promise((r) => setImmediate(r));
};

/** A file that says how much of it was read at once. */
function picked(bytes: number) {
  const reads: number[] = [];
  const file = new File([new Uint8Array(bytes)], "film.mp4", { type: "video/mp4" });
  const slice = file.slice.bind(file);
  Object.defineProperty(file, "slice", { value: (a: number, b: number) => (reads.push(b - a), slice(a, b)) });
  Object.defineProperty(file, "arrayBuffer", { value: () => Promise.reject(new Error("read whole")) });
  return { file, reads };
}

function line(o: { cut?: number; onPut?: (n: number) => void } = {}) {
  const seen = { urls: [] as string[], bytes: 0, slots: 0 };
  return {
    seen,
    up: {
      slot: async () => ({ url: "/u?token=t", blobId: `blob${++seen.slots}` }),
      put: async (url: string, b: Uint8Array) => {
        seen.urls.push(url);
        o.onPut?.(seen.urls.length);
        if (seen.urls.length === o.cut) throw new Error("line cut");
        seen.bytes += b.length;
      },
      wait: async () => {},
    },
  };
}

test("a big file goes up in pieces, and only the cut one is sent again", async () => {
  const s = line({ cut: 3 });
  const { file, reads } = picked(size);
  assert.deepEqual(await fileBody(s.up, file.name, file, file.type), { blobId: "blob1" });
  assert.equal(s.seen.slots, 1);
  assert.equal(s.seen.bytes, size);
  assert.equal(Math.max(...reads), PART_BYTES);
  assert.deepEqual(s.seen.urls.map((u) => Number(u.split("&part=")[1])).slice(0, 5), [0, 1, 2, 2, 3]);
});

test("a big file taken away stops going up and is deleted", async () => {
  const dropped: string[] = [];
  const { file } = picked(size);
  const s = line({ onPut: (n) => void (n === 2 && dropUploads([file], async (id) => void dropped.push(id))) });
  startUploads([file], s.up);
  await settle();
  assert.equal(s.seen.urls.length, 2);
  assert.deepEqual(dropped, ["blob1"]);
});

test("a file over the limit says the limit", async () => {
  const file = { size: STREAM_BYTES + 1 } as Blob;
  await assert.rejects(fileBody(line().up, "disk.img", file, "x/y"), /Files up to 256 MB/);
});
