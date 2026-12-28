// A chat that waits for an OK shows its card on the phone too: the words, Allow and Deny.
import test from "node:test";
import assert from "node:assert/strict";
import { msgOf } from "./live.ts";
import { viewThread } from "./threads.ts";
import type { Thread } from "./types.ts";

const ask = { k: "ask" as const, id: "m2", by: "agt_a", question: "Send the fee?", what: "", task: "tk_1", yes: "Allow", no: "Deny" };

test("a waiting request leaves a place for its card, not only a line that says it waits", () => {
  const m = msgOf(ask as Parameters<typeof msgOf>[0]);
  const t: Thread = { project: { id: "c", n: "Chat" }, thread: { id: "th", n: "Fee", who: [], line: "", at: "", st: "needsYou", q: "", asks: [], live: null, only: false } as unknown as Thread["thread"], messages: [m] };
  assert.match(viewThread(t, {}, ""), /data-askcard="m2"/);
  assert.match(viewThread({ ...t, messages: [] }, {}, ""), /data-asklinks/, "and the link of an invitation has its place when the request is gone");
});

test("waiting requests stand above the writing box, together, with no second line pinned over them", () => {
  const two = [msgOf({ ...ask, id: "m2" } as Parameters<typeof msgOf>[0]), msgOf({ ...ask, id: "m3", task: "tk_2" } as Parameters<typeof msgOf>[0])];
  const t: Thread = { project: { id: "c", n: "Chat" }, thread: { id: "th", n: "Fee", who: [], line: "", at: "", st: "needsYou", q: "", asks: [], live: null, only: false } as unknown as Thread["thread"], messages: two, ask: { id: "a", q: "Send the fee?" } as Thread["ask"] };
  const html = viewThread(t, {}, "");
  assert.match(html, /<div class="cm-dock"><div data-askgroup><div data-askcard="m2"><\/div><div data-askcard="m3"><\/div><\/div>/);
  assert.doesNotMatch(html, /pca pin/);
});
