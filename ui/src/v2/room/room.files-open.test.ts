// A project says who can open its files, beside the chat, and whoever manages it can close them there.
import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "../clock.ts";
import { FILES_LIMIT, FILES_LIMITED, FILES_OPEN, filesOpenOf, type FilesOpen } from "../files-open.ts";
import { keepIn } from "../outbox.ts";
import type { SurfaceCtx } from "../surface.ts";
import { createRoom } from "./room.ts";
import { createSampleData } from "./sample.ts";
import { textOf } from "./vnode.ts";
import { acts, settle } from "./test-boot.ts";

async function room(open: FilesOpen | null) {
  keepIn({ getItem: () => null, setItem: () => undefined });
  const sample = createSampleData();
  const clock = createTestClock();
  const sent: [string, unknown][] = [];
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    get: (n, i) => (n === "room.files_open" ? Promise.resolve(open as never) : sample.data.get(n, i)),
    act: (a, i) => (sent.push([a, i]), a === "room.files_limit" ? Promise.resolve({ ok: true } as never) : sample.data.act(a, i)),
  };
  const ctx: SurfaceCtx = { view: "room", id: "web", theme: "light", data, now: clock.now, later: clock.later, pickFile: async () => [], onAction: () => undefined, onOpen: () => undefined };
  const r = createRoom(ctx, () => undefined);
  await r.ready;
  r.setWidth(1440);
  await settle();
  return { r, sent };
}

test("open files are said to be open, and Limit to added people closes the project", async () => {
  const { r, sent } = await room({ recordId: "rec_web", limited: false, mayLimit: true });
  assert.match(textOf(r.tree()), new RegExp(FILES_OPEN));
  assert.match(textOf(r.tree()), new RegExp(FILES_LIMIT));
  await r.act("files-limit");
  await settle();
  assert.deepEqual(sent.filter(([a]) => a === "room.files_limit"), [["room.files_limit", { recordId: "rec_web" }]]);
  assert.match(textOf(r.tree()), new RegExp(FILES_LIMITED));
  assert.equal(acts(r, "files-limit").length, 0);
});

test("who cannot close them is told, and given no button", async () => {
  const { r } = await room({ recordId: "rec_web", limited: false, mayLimit: false });
  assert.match(textOf(r.tree()), new RegExp(FILES_OPEN));
  assert.equal(acts(r, "files-limit").length, 0);
});

test("when it is not known, nothing is said", async () => {
  const { r } = await room(null);
  assert.doesNotMatch(textOf(r.tree()), /can open its files/);
});

test("closed on the record or the folder is closed, and no access to the record says nothing", () => {
  const all = { level: "manage" };
  assert.deepEqual(filesOpenOf("rec_a", [all, all]), { recordId: "rec_a", limited: false, mayLimit: true });
  for (const items of [[{ ...all, limited: true }, all], [all, { ...all, limited: true }], [all, { level: "none" }]]) assert.deepEqual(filesOpenOf("rec_a", items), { recordId: "rec_a", limited: true, mayLimit: false });
  assert.equal(filesOpenOf("rec_a", [{ level: "none" }, all]), undefined);
  assert.equal(filesOpenOf("rec_a", []), undefined);
});
