import test from "node:test";
import assert from "node:assert/strict";
import { createRemoteScreenHooks } from "./remote-hooks.ts";
import { QUIET_MS, createChatHold, isOwnAction } from "./quiet-reads.ts";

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
  // the chat says it is on screen when it opens and every minute after: nothing round the edges changed
  assert.equal(isOwnAction("sites.chat_viewing"), false);
  assert.equal(isOwnAction("terminal.input"), false);
});

test("a message sent or a chat opened asks the open chat again, and Home's lists only when their quiet time is up", async () => {
  const read: string[] = [];
  let at = 1_000_000;
  const hold = createChatHold(() => at);
  const hooks = createRemoteScreenHooks({ screens: new Map(), read: async (cap) => (read.push(cap), {}), quietMs: QUIET_MS, held: hold.left, now: () => at });
  for (const c of ["projects.list", "tasks.needs_you", "chat.messages.list"]) hooks.capQuery(c).subscribe(() => undefined);
  const settle = () => new Promise((r) => setTimeout(r, 0));
  await settle();
  at += 60_000; // Home was read a minute ago
  read.length = 0;
  for (const cap of ["threads.main", "chat.post", "chat.to_assistant"]) {
    assert.equal(isOwnAction(cap), false);
    hold.begin(cap);
    hooks.invalidate();
    await settle();
  }
  assert.deepEqual(read, ["chat.messages.list", "chat.messages.list", "chat.messages.list"]);
  read.length = 0;
  hooks.invalidate({ now: true }); // any other press of the person's own is still read at once
  await settle();
  assert.deepEqual(read.sort(), ["chat.messages.list", "projects.list", "tasks.needs_you"]);
  hooks.close();
});

test("a line typed in a terminal leaves the lists round the edges alone, however old they are; the next change of anybody reads them", async () => {
  const read: string[] = [];
  let at = 1_000_000;
  const hooks = createRemoteScreenHooks({ screens: new Map(), read: async (cap) => (read.push(cap), {}), quietMs: QUIET_MS, now: () => at });
  for (const c of ["agents.list", "connections.list", "spaces.switcher", "terminal.list"]) hooks.capQuery(c).subscribe(() => undefined);
  const settle = () => new Promise((r) => setTimeout(r, 0));
  await settle();
  at += 60_000;
  read.length = 0;
  hooks.invalidate({ work: true, typed: true });
  await settle();
  assert.deepEqual(read, ["terminal.list"]);
  read.length = 0;
  hooks.invalidate();
  await settle();
  assert.deepEqual(read.sort(), ["agents.list", "connections.list", "spaces.switcher", "terminal.list"]);
  hooks.close();
});
