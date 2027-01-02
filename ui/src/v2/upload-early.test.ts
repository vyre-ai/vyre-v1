// A picked file goes up when it is picked, and what is filed at Send carries what really went.
import test from "node:test";
import assert from "node:assert/strict";
import { startUploads } from "./upload-early.ts";
import { storeFiles } from "./chat-upload.ts";

const world = () => {
  const puts: number[] = [];
  const made: Record<string, unknown>[] = [];
  const data = {
    call: async (cap: string, input: unknown) => {
      if (cap === "files.upload_url") return { url: "/spaces/s/blobs/b1?token=t", blobId: "b1" };
      made.push(input as Record<string, unknown>);
      return { file: { fileId: "f1" } };
    },
    putBlob: async (_url: string, bytes: Uint8Array) => void puts.push(bytes.length),
  };
  return { puts, made, data, up: { slot: (i: unknown) => data.call("files.upload_url", i), put: data.putBlob } };
};

test("a picture of 90 KB is up before Send, and Send moves no bytes", async () => {
  const w = world();
  const file = new File([new Uint8Array(90_000)], "a.png", { type: "image/png" });
  startUploads([file], w.up);
  await new Promise((done) => setImmediate(done));
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(w.puts, [90_000]);
  await storeFiles(w.data, "fld", [{ name: file.name, mime: file.type, file }], "k");
  assert.deepEqual(w.puts, [90_000]);
  assert.deepEqual(w.made[0]?.["content"], { blobId: "b1" });
});

test("a picture made smaller is filed as the kind it now is, under its new name", async () => {
  Object.assign(globalThis, {
    createImageBitmap: async () => ({ width: 3000, height: 2000, close: () => {} }),
    OffscreenCanvas: class {
      getContext() {
        return { clearRect: () => {}, fillRect: () => {}, drawImage: () => {} };
      }
      async convertToBlob({ type }: { type: string }) {
        return new Blob([new Uint8Array(100_000)], { type });
      }
    },
  });
  const w = world();
  const file = new File([new Uint8Array(900_000)], "shot.png", { type: "image/png" });
  startUploads([file], w.up);
  await storeFiles(w.data, "fld", [{ name: file.name, mime: file.type, file }], "k");
  assert.deepEqual(w.puts, [100_000]);
  assert.deepEqual([w.made[0]?.["name"], w.made[0]?.["mime"]], ["shot.webp", "image/webp"]);
});
