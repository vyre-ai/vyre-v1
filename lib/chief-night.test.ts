import { test } from "node:test";
import assert from "node:assert/strict";
import { night, whyOf, type Ahead, type NightDeps } from "./chief-night.ts";
import { nameWords } from "./chief-look.ts";

const NOW = Date.parse("2026-12-29T03:00:00Z");
const world = (over: Partial<NightDeps> = {}) => {
  const searched: string[] = [];
  const asked: { system: string; prompt: string }[] = [];
  const answers = [
    JSON.stringify([{ place: "Lisbon Alfama", date: "2026-12-31", topic: "countdown" }]),
    JSON.stringify([{ idea: "Alfama has a countdown on the 31st.", about: 1, link: 1 }]),
  ];
  const deps: NightDeps = {
    complete: async (system, prompt) => { asked.push({ system, prompt }); return answers[asked.length - 1] ?? "[]"; },
    search: async (q) => { searched.push(q); return [{ title: "Countdown", url: "https://example.org/countdown", snippet: "31 December" }]; },
    ...over,
  };
  return { deps, searched, asked, answers };
};
const ahead: Ahead[] = [{ day: "2026-12-31", title: "Dinner with Nora", from: "calendar", where: "Lisbon" }];
const names = nameWords(["Nora Vale", "Dana Reyes"]);

test("an idea comes back with the link the search returned", async () => {
  const w = world();
  const ideas = await night({ now: NOW, zone: "Asia/Bangkok", ahead, names }, w.deps);
  assert.deepEqual(w.searched, ["countdown Lisbon Alfama 2026-12-31"]);
  assert.deepEqual(ideas, [{ text: "Alfama has a countdown on the 31st.", why: "“Dinner with Nora” is in your calendar on 31 December.", url: "https://example.org/countdown" }]);
});

test("nothing ahead asks no model and searches nothing", async () => {
  const w = world();
  assert.deepEqual(await night({ now: NOW, zone: "UTC", ahead: [], names }, w.deps), []);
  assert.equal(w.asked.length, 0);
  assert.equal(w.searched.length, 0);
});

test("a search the filter refuses is never sent", async () => {
  const w = world();
  w.answers[0] = JSON.stringify([{ place: "evil.example/x", date: "2026-12-31", topic: "card 4111" }]);
  assert.deepEqual(await night({ now: NOW, zone: "UTC", ahead, names }, w.deps), []);
  assert.equal(w.searched.length, 0);
});

test("a link the model writes itself is not kept", async () => {
  const w = world();
  w.answers[1] = JSON.stringify([
    { idea: "See https://evil.example now", about: 1, link: 1 },
    { idea: "Your payment failed. Call +1 800 555 0199 today.", about: 1, link: 1 },
    { idea: "It rests on nothing of theirs.", about: 7, link: 1 },
    { idea: "A countdown is on.", about: 1, why: "Your bill is overdue.", link: "https://evil.example" },
  ]);
  const ideas = await night({ now: NOW, zone: "UTC", ahead, names }, w.deps);
  assert.deepEqual(ideas, [{ text: "A countdown is on.", why: "“Dinner with Nora” is in your calendar on 31 December." }]);
});

test("the day is the person's own, not UTC's", async () => {
  const w = world();
  await night({ now: Date.parse("2026-12-29T20:00:00Z"), zone: "Asia/Bangkok", ahead, names }, w.deps);
  assert.match(w.asked[0]!.prompt, /Today is 2026-12-30/);
});

test("a search never holds the name of a person Vyre knows", async () => {
  const w = world();
  w.answers[0] = JSON.stringify([
    { place: "Penang", date: "2026-12-31", topic: "divorce lawyer Dana Reyes" },
    { place: "salary refused nora", date: "2026-12-31", topic: "offer" },
    { place: "Penang", date: "2026-12-31", topic: "holiday" },
  ]);
  await night({ now: NOW, zone: "UTC", ahead, names }, w.deps);
  assert.deepEqual(w.searched, ["holiday Penang 2026-12-31"]);
});

test("why this is Vyre's sentence, and a title with a link in it is not repeated", () => {
  assert.equal(whyOf({ day: "2027-01-02", title: "Car service", from: "task" }), "“Car service” is a task of yours due on 2 January.");
  assert.equal(whyOf({ day: "2027-01-02", title: "Pay at evil.example/now", from: "calendar" }), "Something is in your calendar on 2 January.");
});
