import test from "node:test";
import assert from "node:assert/strict";
import { createRemoteScreenHooks } from "./remote-hooks.ts";
import { QUIET_MS, isOwnAction } from "./quiet-reads.ts";

test("many changes from others re-read the open chat every time, and a side list not again until its wait is up; the person's own action reads both at once", async () => {
  const read: string[] = [];
  const hooks = createRemoteScreenHooks({ screens: new Map(), read: async (cap) => (read.push(cap), {}), quietMs: QUIET_MS });
  for (const c of ["projects.list", "chat.messages.list"]) hooks.capQuery(c).subscribe(() => undefined);
  const settle = () => new Promise((r) => setTimeout(r, 0));
  await settle();
  read.length = 0;
  for (let i = 0; i < 3; i++) {
    hooks.invalidate();
    await settle();
  }
  assert.deepEqual(read, ["chat.messages.list", "chat.messages.list", "chat.messages.list"]);
  read.length = 0;
  hooks.invalidate({ now: true });
  await settle();
  assert.deepEqual(read.sort(), ["chat.messages.list", "projects.list"]);
  hooks.close();
});

test("what the app writes by itself is not the person's own action", () => {
  assert.equal(isOwnAction("projects.create"), true);
  assert.equal(isOwnAction("threads.mark_read"), false);
  assert.equal(isOwnAction("devices.touch"), false);
});
