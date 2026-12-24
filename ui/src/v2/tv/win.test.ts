// What counts as a win, and what the screen says about it.
import test from "node:test";
import assert from "node:assert/strict";
import { winHtml, won } from "./win.ts";
import type { Slide } from "./queries.ts";

const calls = (value: number, more: Partial<Slide> = {}): Slide => ({
  id: "s1", kind: "number", number: "booked calls", period: "month", goal: 5, figure: { known: true, value, periodName: "This month" }, ...more,
});

test("a number with a goal that went up is a win", () => {
  assert.equal(won([calls(3)], [calls(4)])?.id, "s1");
});

test("nothing else is", () => {
  assert.equal(won([calls(3)], [calls(3)]), null);
  assert.equal(won([calls(3)], [calls(2)]), null);
  assert.equal(won([], [calls(4)]), null, "the first answer, or a new slide");
  assert.equal(won([calls(3, { goal: undefined })], [calls(4, { goal: undefined })]), null, "no goal");
  assert.equal(won([calls(3)], [calls(4, { number: "payments" })]), null, "the slide shows something else now");
  assert.equal(won([calls(3, { figure: { known: false } })], [calls(4)]), null, "it was not known before");
  assert.equal(won([calls(3)], [calls(4, { figure: { known: true, value: 4, periodName: "Today" } })]), null, "another stretch of time");
});

test("the win says what went up and what is left, and no name of anybody", () => {
  const text = winHtml(calls(4)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  assert.equal(text, "Booked calls went up. Now 4 this month. One to go.");
  assert.match(winHtml(calls(5)), /The goal is reached\./);
  assert.match(winHtml(calls(4, { title: "<img src=x>" })), /&lt;img src=x&gt; went up\./);
});

test("the agent who keeps the number is on the win too", () => {
  assert.match(winHtml(calls(4, { figure: { known: true, value: 4, keeper: "agt_mira" } })), /class="fc v2-faces"/);
  assert.doesNotMatch(winHtml(calls(4)), /class="fc/);
});
