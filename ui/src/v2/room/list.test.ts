// The list of threads hidden on this device stays hidden the next time the chat is opened, and comes back the same way.
import test from "node:test";
import assert from "node:assert/strict";
import { keepDraftsIn } from "../kept-words.ts";
import { boot } from "./test-boot.ts";

test("hiding the list of threads is remembered", async () => {
  const kept = new Map<string, string>();
  keepDraftsIn({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) });
  const open = async () => {
    const { room } = await boot();
    room.setWidth(1440);
    return room;
  };
  const first = await open();
  assert.equal(first.state.side, true);
  await first.act("list-toggle");
  assert.equal(first.state.side, false);
  const next = await open();
  assert.equal(next.state.side, false, "hidden last time, shown again");
  await next.act("list-toggle");
  assert.equal((await open()).state.side, true);
  keepDraftsIn(null);
});
