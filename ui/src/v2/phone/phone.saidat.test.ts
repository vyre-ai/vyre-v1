// The time beside an agent's name on the phone: the moment comes with the live message, the words are written when the chat is drawn.
import test from "node:test";
import assert from "node:assert/strict";
import { clockIn } from "../../../../lib/zones.ts";
import { msgOf } from "./live.ts";
import { saidAt, timed } from "./said-at.ts";
import { viewThread } from "./threads.ts";
import type { Thread } from "./types.ts";

const now = Date.UTC(2026, 11, 31, 14, 0);
const five = Date.UTC(2026, 11, 31, 13, 5);
/** 13:05 or 1:05 PM, as this device writes its clock */
const FIVE = clockIn(five, "UTC");
const drawn = (by: string, ts?: number): string => {
  const live = { k: "m", id: "m1", day: "", at: "", by, text: "Version 3 is ready.", ...(ts === undefined ? {} : { ts }) } as Parameters<typeof msgOf>[0];
  const t: Thread = { project: { id: "p", n: "p" }, thread: { id: "t", n: "Chat", who: ["agt_q"], line: "", at: "", st: "active", q: "", asks: [], live: null, only: null }, messages: [msgOf(live)] };
  return viewThread(timed(t, "usr_me", now, "UTC"), {}, "", { me: "usr_me", names: { agt_q: "Quill", usr_me: "Ann" } });
};

test("today's message says its clock time, an older one says its day first", () => {
  assert.equal(saidAt(five, now, "UTC"), FIVE);
  assert.equal(saidAt(Date.UTC(2026, 11, 30, 13, 5), now, "UTC"), "Yesterday " + FIVE);
  assert.equal(saidAt(Date.UTC(2026, 11, 28, 13, 5), now, "UTC"), "Mon 28 Dec " + FIVE);
});

test("the day turns over in the Space's own time zone", () => {
  assert.equal(saidAt(Date.UTC(2026, 11, 30, 18, 0), now, "Asia/Bangkok"), clockIn(Date.UTC(2026, 11, 31, 1, 0), "UTC"));
});

test("a live message from an agent shows its time beside the name", () => {
  assert.ok(drawn("agt_q", five).includes(`<span>${FIVE}</span>`));
});

test("your own message, and one with no moment, show no time", () => {
  assert.ok(!drawn("usr_me", five).includes(FIVE));
  assert.doesNotMatch(drawn("agt_q"), /\d:\d\d/);
});
