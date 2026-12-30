// A file starts going up when it is picked: Send only files it, and a file taken away again is deleted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DIRECT_BYTES } from "../../../lib/file-limits.ts";
import { storeFiles } from "./chat-upload.ts";
import { dropUploads, startUploads } from "./upload-early.ts";

const big = (name = "scan.pdf"): File => new File([new Uint8Array(DIRECT_BYTES + 1)], name, { type: "application/pdf" });
const settle = (): Promise<void> => new Promise((r) => setImmediate(r));

function space(o: { fail?: number; gone?: boolean } = {}) {
  const seen = { puts: 0, waits: [] as number[], dropped: [] as string[], made: [] as unknown[] };
  let slots = 0;
  let fail = o.fail ?? 0;
  let gone = o.gone ?? false;
  const put = async (): Promise<void> => {
    seen.puts++;
    if (fail-- > 0) throw new Error("line cut");
  };
  const up = {
    slot: async () => ({ url: "/u", blobId: `blob${++slots}` }),
    put,
    wait: async (ms: number) => void seen.waits.push(ms),
  };
  const data = {
    putBlob: put,
    call: async (cap: string, input: unknown) => {
      if (cap === "files.upload_url") return up.slot();
      assert.equal(cap, "files.create");
      seen.made.push((input as { content: unknown }).content);
      if (gone) {
        gone = false;
        throw Object.assign(new Error("That blob is not in the store."), { code: "validation.not_found" });
      }
      return { file: { fileId: "f1" } };
    },
  };
  return { seen, up, data, drop: async (id: string) => void seen.dropped.push(id) };
}

test("a picked file is up before Send, and Send does not send it twice", async () => {
  const s = space();
  const file = big();
  startUploads([file], s.up);
  await settle();
  assert.equal(s.seen.puts, 1);
  assert.equal(s.seen.made.length, 0, "nothing is filed before Send");
  await storeFiles(s.data, "fold", [{ name: file.name, file }], "k");
  assert.equal(s.seen.puts, 1);
  assert.deepEqual(s.seen.made, [{ blobId: "blob1" }]);
});

test("a small file is not sent early, it travels with Send", async () => {
  const s = space();
  startUploads([new File(["hi"], "note.txt")], s.up);
  await settle();
  assert.equal(s.seen.puts, 0);
});

test("a file taken away again is deleted on the server", async () => {
  const s = space();
  const file = big();
  startUploads([file], s.up);
  dropUploads([file], s.drop);
  await settle();
  assert.deepEqual(s.seen.dropped, ["blob1"]);
});

test("a cut line is tried again after a pause", async () => {
  const s = space({ fail: 2 });
  const file = big();
  startUploads([file], s.up);
  await settle();
  assert.deepEqual(s.seen.waits, [1000, 3000]);
  await storeFiles(s.data, "fold", [{ name: file.name, file }], "k");
  assert.deepEqual(s.seen.made, [{ blobId: "blob3" }]);
});

test("an early upload that gave up is done again at Send, with pauses", async () => {
  const s = space({ fail: 4 });
  const file = big();
  startUploads([file], s.up);
  await settle();
  await storeFiles(s.data, "fold", [{ name: file.name, file }], "k");
  assert.equal(s.seen.puts, 5);
});

test("an upload the server has already cleared away goes up again", async () => {
  const s = space({ gone: true });
  const file = big();
  startUploads([file], s.up);
  await settle();
  await storeFiles(s.data, "fold", [{ name: file.name, file }], "k");
  assert.deepEqual(s.seen.made, [{ blobId: "blob1" }, { blobId: "blob2" }]);
});
