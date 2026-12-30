// A large file chosen on a phone goes up before Send, and taking it off deletes it.
import assert from "node:assert/strict";
import test from "node:test";
import { DIRECT_BYTES } from "../../../../lib/file-limits.ts";
import { createPhoneFiles } from "./chat-files.ts";
import type { PhoneFilesHost } from "./chat-files.ts";

test("the upload starts when the file is chosen, and taking it off deletes it", async () => {
  const asked: [string, unknown][] = [];
  let puts = 0;
  const big = new File([new Uint8Array(DIRECT_BYTES + 1)], "scan.pdf");
  const ctx = {
    pickFile: async () => [big],
    putBlob: async () => void puts++,
    later: (_ms: number, fn: () => void) => (fn(), () => undefined),
    data: { act: async (a: string, i: unknown) => (asked.push([a, i]), { url: "/u", blobId: "blob1" }) },
  };
  const files = createPhoneFiles({ ctx: () => ctx, place: () => "chat", say: () => undefined, render: () => undefined } as unknown as PhoneFilesHost);
  const settle = (): Promise<void> => new Promise((done) => setImmediate(done));
  await files.pick();
  await settle();
  assert.equal(puts, 1, "sent before Send was pressed");
  files.drop(0);
  await settle();
  assert.deepEqual(asked.at(-1), ["files.place.uploadDrop", { blobId: "blob1" }]);
});
