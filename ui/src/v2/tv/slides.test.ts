// What a slide says, from the data alone.
import test from "node:test";
import assert from "node:assert/strict";
import { COLOURS, recipe } from "../faces/shapes.ts";
import { nameOf, slideHtml, tintOf } from "./slides.ts";
import { askHtml, footHtml, stripHtml } from "./render.ts";
import type { View } from "./render.ts";
import { maps } from "./live.ts";
import type { Slide } from "./queries.ts";

const w = { now: Date.parse("2026-12-22T03:00:00Z"), today: "2026-12-22" };
const words = (html: string): string => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const number = (more: Partial<Slide>): Slide => ({ id: "a", kind: "number", number: "booked calls", ...more });

test("a number that is not known says why, and shows no figure", () => {
  for (const figure of [{ known: false, why: "Nobody typed it in." }, { known: false, ask: "Where does this number live?" }, undefined, { known: true }]) {
    const html = slideHtml(number({ goal: 9, as: "places", ...(figure ? { figure } : {}) }), w);
    assert.doesNotMatch(words(html), /\d/);
    assert.doesNotMatch(html, /class="(pl|bar|n)"/);
    assert.match(words(html), /Booked calls (Nobody typed it in\.|Where does this number live\?|This number is not known yet\.)/);
  }
});

test("a number with a goal says how far there is to go; one without says what it was", () => {
  const goal = slideHtml(number({ as: "places", goal: 5, by: "2027-01-31", figure: { known: true, value: 3, periodName: "This month" } }), w);
  assert.equal(words(goal), "3 booked calls this month Two to go by 31 January.");
  assert.equal(goal.match(/<i class="on">/g)?.length, 3);
  assert.equal(goal.match(/<i class="">/g)?.length, 2);
  const was = number({ figure: { known: true, value: 14, was: 11, wasName: "November" } });
  assert.equal(words(slideHtml(was, w)), "14 booked calls November had 11 by now.");
  assert.match(words(slideHtml(number({ figure: { known: true, value: 2, was: 1, wasName: "yesterday", periodName: "Today" } }), w)), /booked calls today 1 yesterday\./);
  const money = number({ title: "Money", as: "bar", goal: 20000, figure: { known: true, value: 25000, currency: "USD" } });
  assert.match(words(slideHtml(money, w)), /\$25,000 money The goal is reached\./);
  assert.match(slideHtml(money, w), /data-w="100"/);
});

test("a countdown counts from the company's day", () => {
  const slide: Slide = { id: "c", kind: "countdown", text: "the move", date: "2027-02-05" };
  assert.equal(words(slideHtml(slide, w)), "45 days until the move 5 February");
  assert.equal(words(slideHtml({ ...slide, text: "", date: "2026-12-23" }, w)), "1 day until 23 December");
  assert.equal(nameOf(slide), "Countdown to the move");
});

test("words from data are never markup", () => {
  const bad = '<img src=x onerror="a()">';
  const slides: Slide[] = [
    { id: bad, kind: "text", text: bad },
    { id: "b", kind: "number", number: bad, figure: { known: false, why: bad } },
    { id: "c", kind: "countdown", text: bad, date: "2027-01-01" },
  ];
  const v: View = { slides, canChange: true, today: w.today, i: 0, paused: false, adding: "", note: bad, canUndo: false, screens: [], pairing: false, typed: "", problem: "" };
  for (const html of [...slides.map((s) => slideHtml(s, w)), stripHtml(v, w), footHtml(v), footHtml({ ...v, pairing: true, typed: bad, problem: bad })]) assert.doesNotMatch(html, /<img/);
});

test("who cannot change the slides is offered nothing to change them with", () => {
  const v: View = { slides: [{ id: "a", kind: "clock" }, { id: "b", kind: "text", text: "Hello" }], canChange: false, today: w.today, i: 0, paused: false, adding: "", note: "", canUndo: false, screens: ["tvp_1"], pairing: false, typed: "", problem: "" };
  assert.doesNotMatch(footHtml(v), /data-a="(pair|off)"/);
  assert.doesNotMatch(stripHtml(v, w), /data-a="(add|del)"/);
  assert.match(words(footHtml(v)), /1 of 2, 12 seconds Full screen/);
  assert.equal(words(askHtml({ ...v, slides: [] })), "The TV has no slides yet. An admin can add them.");
  assert.doesNotMatch(askHtml({ ...v, slides: [] }), /button/);
  assert.match(askHtml({ ...v, slides: [], canChange: true }), /A clock<\/button>.*A message<\/button>/);
  assert.doesNotMatch(footHtml({ ...v, slides: [] }), /data-a="(prev|full)"/);
});

test("a slide keeps the colour it was given", () => {
  assert.equal(tintOf({ kind: "clock", colour: "coral" }), "#EE6A6E");
  assert.notEqual(tintOf({ kind: "clock" }), tintOf({ kind: "text" }));
});

test("the screen asks only for what the server has", () => {
  assert.deepEqual([...Object.keys(maps.get), ...Object.keys(maps.act)].sort(), ["numbers.list", "tv.add", "tv.change", "tv.move", "tv.pair", "tv.remove", "tv.show", "tv.stop"]);
});

test("a number an agent keeps shows that agent's face, in the agent's colour; one a person keeps shows none", () => {
  const kept = number({ figure: { known: true, value: 3, keeper: "agt_mira" } });
  const html = slideHtml(kept, w);
  assert.match(html, /class="fc v2-faces"[\s\S]*<svg/);
  assert.doesNotMatch(html, / style=/, "the television page refuses styles written into the markup");
  assert.equal(tintOf(kept), COLOURS[recipe("agt_mira").colour]!.body);
  assert.equal(tintOf({ ...kept, colour: "moss" }), COLOURS["moss"]!.body, "a colour somebody chose stays");
  assert.doesNotMatch(slideHtml(number({ figure: { known: true, value: 3, keeper: "per_ana" } }), w), /fc/);
});
