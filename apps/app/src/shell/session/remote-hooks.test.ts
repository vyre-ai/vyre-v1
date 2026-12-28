// @tsx
// The tick a card follows: each invalidate of the session reaches whoever listens, on the same beat as the live queries.
import test from "node:test";
import assert from "node:assert/strict";
import { createRemoteScreenHooks } from "./remote-hooks.ts";

test("a card that reads by capability hears each invalidate, and stops when it leaves", () => {
  const hooks = createRemoteScreenHooks({ screens: new Map(), read: async () => ({}) });
  let heard = 0;
  const off = hooks.onInvalidate(() => {
    heard += 1;
  });
  hooks.invalidate();
  assert.equal(heard, 1);
  off();
  hooks.invalidate();
  assert.equal(heard, 1);
});

test("when only work moved, what the person set up is not read again, and everything else is", async () => {
  const read: string[] = [];
  const hooks = createRemoteScreenHooks({ screens: new Map(), read: async (cap) => (read.push(cap), {}) });
  const offs = ["connections.list", "tasks.needs_you"].map((c) => hooks.capQuery(c).subscribe(() => undefined));
  const settle = () => new Promise((r) => setTimeout(r, 0));
  await settle();
  read.length = 0;
  hooks.invalidate({ work: true });
  await settle();
  assert.deepEqual(read, ["tasks.needs_you"]);
  read.length = 0;
  hooks.invalidate();
  await settle();
  assert.deepEqual(read.sort(), ["connections.list", "tasks.needs_you"]);
  for (const off of offs) off();
});

test("a change drops shared answers before any live query reads again", async () => {
  const order: string[] = [];
  const hooks = createRemoteScreenHooks({
    screens: new Map(),
    read: async (cap) => (order.push(`read ${cap}`), {}),
  });
  const offQuery = hooks.capQuery("files.list").subscribe(() => undefined);
  await new Promise((r) => setTimeout(r, 0));
  order.length = 0;
  const off = hooks.onInvalidate(() => order.push("drop shared"));
  hooks.invalidate();
  await new Promise((r) => setTimeout(r, 0));
  off();
  offQuery();
  assert.deepEqual(order, ["drop shared", "read files.list"]);
});
