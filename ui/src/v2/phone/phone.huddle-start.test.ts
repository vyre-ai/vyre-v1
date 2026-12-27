import { test } from "node:test";
import assert from "node:assert/strict";
import { viewThread } from "./threads.ts";
import { makeClickMore } from "./click2.ts";
import type { Host } from "./click.ts";
import type { Thread } from "./types.ts";

const thread: Thread = { project: { id: "g1", n: "Launch" }, thread: { id: "th1", n: "Plan", who: [], line: "", at: "", st: "active", q: "", asks: [], live: null, only: null }, messages: [] };

test("a phone chat has a Huddle button beside its menu", () => {
  assert.match(viewThread(thread, {}, ""), /data-a="huddle" data-id="th1" aria-label="Huddle"[\s\S]*data-a="chatmenu"|data-a="chatmenu"[\s\S]*data-a="huddle" data-id="th1" aria-label="Huddle"/);
});

test("pressing it opens the huddle of this chat", () => {
  const opened: unknown[] = [];
  const h = { el: { contains: () => true }, ctx: () => ({ id: "g1:th1", onOpen: (o: unknown) => opened.push(o) }), D: {}, u: {}, render: () => {}, view: () => "thread" } as unknown as Host;
  makeClickMore(h)({ target: { closest: () => ({ dataset: { a: "huddle", id: "th1" } }) } } as unknown as MouseEvent);
  assert.deepEqual(opened, [{ kind: "huddle", id: "th1", view: "huddle" }]);
});
