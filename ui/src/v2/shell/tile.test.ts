import assert from "node:assert/strict";
import test from "node:test";
import { panelHtml } from "./card.ts";
import { recordCard } from "./live.ts";
import { figure, kind, picture, state } from "./tile.ts";
import type { Project } from "./types.ts";
import { setCurrentZones } from "../../../../lib/zones.ts";

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 26, 12).getTime();
const p = (o: Partial<Project> = {}): Project => ({
  id: "a", title: "Book 10 demo calls", num: "3", of: "of 10", trend: "On pace", line: "Testing the form",
  team: [{ id: "mira", name: "Mira" }], spent: 0, budget: null, ...o,
} as Project);

const number = (): Project => p({ from: NOW - 6 * DAY, to: NOW + 6 * DAY, start: 0, target: 10, readings: [{ at: NOW - 4 * DAY, value: 1 }, { at: NOW - 2 * DAY, value: 3 }] });

test("each kind draws its own picture: the line, the stops, the runs and the days", () => {
  assert.equal(kind(number()), "number");
  assert.match(picture(number(), 288), /<path class="ln"[\s\S]*<small>20 Dec<\/small><small class="r">10 by 1 Jan<\/small>/);
  const stops = p({ stops: { done: 2, total: 4, what: "steps" }, to: NOW + DAY });
  assert.equal(kind(stops), "stops");
  assert.equal((picture(stops, 288).match(/ r="(5|4\.25)"/g) ?? []).length, 4);
  assert.deepEqual(figure(stops, NOW), { big: "2", of: "of 4 steps", word: false });
  const runs = p({ runs: { ok: [true, true, false], next: NOW + DAY } });
  assert.match(picture(runs, 288), /Last 3<\/small><small class="r">Next/);
  assert.equal(figure(runs, NOW).big, "Tomorrow");
  const days = p({ from: NOW - 2 * DAY, days: [0, 2, 5] });
  assert.equal((picture(days, 288).match(/<rect/g) ?? []).length, 3);
});

test("a fact that is missing leaves only the face: nothing is made up", () => {
  for (const o of [{}, { target: 10, start: 0 }, { days: [] }, { stops: { done: 0, total: 1 } }]) {
    const html = picture(p(o), 288);
    assert.match(html, /class="fc"/, JSON.stringify(o));
    assert.doesNotMatch(html, /<svg class="g"|<small/, JSON.stringify(o));
  }
});

test("the word on the right: the question first, then how the work stands, and nothing for repeating work that goes well", () => {
  assert.equal(state(p({ ask: { id: "q", text: "Send it?", action: "Send" } as Project["ask"] })), "Needs you");
  assert.equal(state(p({ status: "stuck" })), "Stuck");
  assert.equal(state(p({ paused: true })), "Paused");
  assert.equal(state(p({ runs: { ok: [true], next: NOW } })), "");
  assert.equal(state(p({ runs: { ok: [], next: NOW } })), "", "a job that never ran has not failed");
  assert.equal(state(p({ runs: { ok: [true, false], next: NOW } })), "Failed");
  assert.equal(state(p({ ...number(), trend: "Too early to call" })), "Too early");
});

test("Behind, Stuck, Failed and Missed are in ink, and only Needs you is amber", () => {
  assert.match(panelHtml(p({ runs: { ok: [false], next: NOW } }), null, null, NOW), /class="tr hot">Failed/);
  assert.match(panelHtml(p({ trend: "Behind" }), null, null, NOW), /class="tr hot">Behind/);
  assert.match(panelHtml(p({ ask: { id: "q", text: "Send it?", action: "Send" } as Project["ask"] }), null, null, NOW), /class="tr ask">Needs you/);
  assert.match(panelHtml(p(), null, null, NOW), /class="tr">On pace/);
});

test("a project past its last day shows the day alone", () => {
  assert.deepEqual(figure(p({ from: NOW - 20 * DAY, to: NOW - 3 * DAY, days: [1] }), NOW), { big: "Day 21", of: "", word: false });
});

test("the days and times are the Space's, whatever the computer's zone is", () => {
  const next = Date.UTC(2026, 11, 27, 20);
  const at = (space: string): string => {
    setCurrentZones({ space, viewer: "UTC" });
    const f = figure(p({ runs: { ok: [], next } }), Date.UTC(2026, 11, 26, 12));
    setCurrentZones(null);
    return `${f.big} ${f.of}`.trim();
  };
  assert.equal(at("UTC"), "Tomorrow");
  assert.equal(at("Asia/Bangkok"), "Monday 3 AM");
});

test("a number with a unit is written with it, at the finish line", () => {
  assert.match(picture(p({ ...number(), unit: "money" }), 288), /class="r">\$10 by/);
});

test("a project with nothing to draw and nobody on it is a short card, and its stage is never the big figure", () => {
  const card = panelHtml(recordCard({ projectId: "p1", title: "orchard-labels", status: "planning", openTasks: 0 }), null, null, NOW);
  assert.match(card, /x7-tile[^"]* flat/);
  assert.doesNotMatch(card, /x7-pic|x7-c2n word/);
  assert.match(card, /<i>No open tasks<\/i>/);
  assert.doesNotMatch(card, /Planning/, "nearly every new project says it, so it tells nothing");
  assert.doesNotMatch(card, /x7-pline/, "no room is kept for a sentence that is not there");
});

test("a card with a lead or a picture keeps its full height", () => {
  assert.doesNotMatch(panelHtml(p(), null, null, NOW), / flat/);
});
