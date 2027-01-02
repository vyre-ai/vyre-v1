// A picture going into a chat is sent small and under its new name, on a device that writes WebP and on one that does not.
import test from "node:test";
import assert from "node:assert/strict";
import { shrunk } from "./shrink.ts";

/** A stand-in for the browser drawing: `writes` are the kinds it can make, `bytes` how big each comes out at quality 0.85. */
const device = (writes: string[], bytes: number, width = 3000, height = 2000): { sizes: number[][] } => {
  const seen = { sizes: [] as number[][] };
  Object.assign(globalThis, {
    createImageBitmap: async () => ({ width, height, close: () => {} }),
    OffscreenCanvas: class {
      width: number;
      height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        seen.sizes.push([w, h]);
      }
      getContext() {
        return { clearRect: () => {}, fillRect: () => {}, drawImage: () => {} };
      }
      async convertToBlob({ type, quality }: { type: string; quality: number }) {
        const kind = writes.includes(type) ? type : "image/png";
        return new Blob([new Uint8Array(Math.round((bytes * quality) / 0.85))], { type: kind });
      }
    },
  });
  return seen;
};
const shot = (size: number): File => new File([new Uint8Array(size)], "Screenshot 1.png", { type: "image/png" });

test("a large screenshot goes as a WebP, 2000 px on the long side", async () => {
  const seen = device(["image/webp", "image/jpeg"], 150_000);
  const out = await shrunk(shot(2_000_000));
  assert.deepEqual([out.name, out.type, out.size], ["Screenshot 1.webp", "image/webp", 150_000]);
  assert.deepEqual(seen.sizes, [[2000, 1333]]);
});

test("where WebP cannot be written it goes as a JPEG", async () => {
  device(["image/jpeg"], 180_000);
  const out = await shrunk(shot(2_000_000));
  assert.deepEqual([out.name, out.type], ["Screenshot 1.jpg", "image/jpeg"]);
});

test("a small picture, a file that is no picture, and one that would not get smaller stay as they are", async () => {
  device(["image/webp"], 150_000, 800, 600);
  const small = shot(90_000);
  assert.equal(await shrunk(small), small);
  const paper = new File([new Uint8Array(900_000)], "a.pdf", { type: "application/pdf" });
  assert.equal(await shrunk(paper), paper);
  device(["image/webp"], 900_000);
  const tight = shot(300_000);
  assert.equal(await shrunk(tight), tight);
});
