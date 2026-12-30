// In a chat on a computer a large file goes up as soon as it is chosen, and taking it away deletes it.
import assert from "node:assert/strict";
import test from "node:test";
import { DIRECT_BYTES } from "../../../../lib/file-limits.ts";
import { createTestClock } from "../clock.ts";
import { keepIn } from "../outbox.ts";
import type { SurfaceCtx } from "../surface.ts";
import { createRoom } from "./room.ts";
import { createSampleData } from "./sample.ts";
import { acts, settle } from "./test-boot.ts";

test("a chosen file is up before Send, and taking it away deletes it", async () => {
  keepIn({ getItem: () => null, setItem: () => undefined });
  const sample = createSampleData();
  const clock = createTestClock();
  const asked: [string, unknown][] = [];
  let puts = 0;
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    act: async (a, i) => {
      if (!a.startsWith("files.place.")) return sample.data.act(a, i);
      asked.push([a, i]);
      return { url: "/u", blobId: "blob1" };
    },
  };
  const big = new File([new Uint8Array(DIRECT_BYTES + 1)], "scan.pdf");
  const ctx: SurfaceCtx = { view: "room", id: "calls", theme: "light", data, now: clock.now, later: clock.later, pickFile: async () => [big], putBlob: async () => void puts++, onAction: () => undefined, onOpen: () => undefined };
  const r = createRoom(ctx, () => undefined);
  await r.ready;
  await r.act("attach");
  await settle();
  assert.equal(puts, 1, "sent before Send was pressed");
  const off = acts(r, "drop-file")[0];
  assert.ok(off, "the file can be taken away");
  await r.act("drop-file", off.data);
  await settle();
  assert.deepEqual(asked.at(-1), ["files.place.uploadDrop", { blobId: "blob1" }]);
});
