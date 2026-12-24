// What a sentence typed to the TV asks for, and how it is carried out.
import test from "node:test";
import assert from "node:assert/strict";
import { read } from "./say.ts";
import { apply } from "./apply.ts";
import type { Act } from "./apply.ts";
import { maps } from "./live.ts";
import { sample } from "./sample.ts";
import type { Slide } from "./queries.ts";

const slides: Slide[] = [
  { id: "a", kind: "number", number: "booked calls", as: "places", goal: 5, period: "month", figure: { known: true, value: 3 } },
  { id: "b", kind: "countdown", text: "the move", date: "2027-02-05" },
  { id: "c", kind: "text", text: "Welcome, Tidewater" },
  { id: "d", kind: "number", number: "payments", title: "Money", as: "bar", goal: 25000, figure: { known: true, value: 18420, currency: "USD" } },
];
const numbers = ["booked calls", "payments", "replies", "new replies"];
const ask = (t: string, at = "a", adding = false) => read(t, { slides, numbers, at, today: "2026-12-22", adding });
const added = (t: string) => {
  const q = ask(t);
  assert.equal(q?.do, "add", t);
  return q?.do === "add" ? q.slide : null;
};
const told = (t: string, at = "a"): string => {
  const q = ask(t, at);
  return q?.do === "tell" ? q.note : `not told: ${JSON.stringify(q)}`;
};
const changed = (t: string, at = "a") => {
  const q = ask(t, at);
  assert.equal(q?.do, "change", `${t}: ${JSON.stringify(q)}`);
  return q?.do === "change" ? q : null;
};
const one = (t: string, at = "a") => changed(t, at)!.changes[0]!;

test("a number is added by its name, and only a name there is", () => {
  assert.deepEqual(added("add replies"), { kind: "number", number: "replies" });
  assert.deepEqual(added("Please show me new replies."), { kind: "number", number: "new replies" });
  assert.deepEqual(added("add a slide for replies"), { kind: "number", number: "replies" });
  assert.deepEqual(added("replies"), { kind: "number", number: "replies" });
  assert.equal(ask("add booked call")?.do, "show");
  assert.equal(told("add refunds"), 'No number is called "refunds".');
  assert.equal(told("show me refunds"), 'No number is called "refunds".');
  assert.deepEqual(added("add replies as a bar with a goal of 50 by 31 January in green this month"), {
    kind: "number", number: "replies", as: "bar", goal: 50, by: "2027-01-31", colour: "moss", period: "month",
  });
  assert.equal(told("add replies as a bar"), 'A bar needs a goal. Type one, like "goal of 50".');
});

test("a number already on the TV is shown, or changed, not added twice", () => {
  assert.deepEqual(ask("add booked calls this month", "b"), { do: "show", id: "a", note: "Booked calls is slide 1 already." });
  assert.equal(one("add booked calls this month as a bar", "b").slide.as, "bar");
});

test("messages, countdowns and clocks", () => {
  assert.deepEqual(added("say lunch at one"), { kind: "text", text: "Lunch at one" });
  assert.deepEqual(added("add a message saying Lunch at one"), { kind: "text", text: "Lunch at one" });
  assert.deepEqual(added('"Green is good"'), { kind: "text", text: "Green is good" });
  assert.deepEqual(added("welcome Tidewater"), { kind: "text", text: "Welcome Tidewater" });
  assert.deepEqual(added("say <b>hi</b>"), { kind: "text", text: "<b>hi</b>" });
  assert.deepEqual(added("countdown to 31 January"), { kind: "countdown", date: "2027-01-31" });
  assert.deepEqual(added("add a countdown to the move on 5 February"), { kind: "countdown", date: "2027-02-05", text: "the move" });
  assert.deepEqual(added("countdown to christmas"), { kind: "countdown", date: "2026-12-25", text: "christmas" });
  assert.deepEqual(added("days until Friday"), { kind: "countdown", date: "2026-12-25" });
  assert.equal(told("add a countdown"), "Which day should it count to?");
  assert.equal(told("countdown to 31 February"), "Which day should it count to?");
  assert.deepEqual(added("add a clock"), { kind: "clock" });
  assert.deepEqual(added("show the time"), { kind: "clock" });
  assert.deepEqual(ask("add a slide"), { do: "ask" });
  assert.equal(one("make it say Lunch at two", "c").slide.text, "Lunch at two");
});

test("slides are removed by name, place or this one", () => {
  assert.deepEqual(ask("remove money"), { do: "remove", ids: ["d"] });
  assert.deepEqual(ask("remove the countdown"), { do: "remove", ids: ["b"] });
  assert.deepEqual(ask("take off this one", "c"), { do: "remove", ids: ["c"] });
  assert.deepEqual(ask("delete slide 2"), { do: "remove", ids: ["b"] });
  assert.deepEqual(ask("hide the last slide"), { do: "remove", ids: ["d"] });
  assert.equal(told("remove replies"), "No slide shows that.");
  assert.equal(told("remove slide 9"), "No slide shows that.");
  assert.equal(read("remove this", { slides: [slides[0]!], numbers, at: "a", today: "2026-12-22" })?.do, "tell");
});

test("colour, only the colours a slide may have, by the drawing's words", () => {
  assert.equal(one("make it green").slide.colour, "moss");
  assert.equal(changed("make it green")!.note, "Booked calls is green now.");
  assert.equal(one("make money teal").slide.colour, "lagoon");
  assert.equal(one("colour the countdown berry").id, "b");
  assert.equal(changed("make it white")!.note, "Stone is the closest to white.");
  assert.equal(ask("make it lime"), null);
});

test("as a bar, circles or a number, goal, period and name", () => {
  assert.equal(one("as a bar").slide.as, "bar");
  assert.equal(one("show money as a number").slide.as, "number");
  assert.equal(told("money as circles"), "Circles need a goal of 20 or less.");
  assert.equal(told("as a bar", "c"), 'Try "make it green" or "goal of 15".');
  assert.deepEqual(one("goal of 15").slide, { kind: "number", number: "booked calls", as: "places", goal: 15, period: "month" });
  assert.equal(one("goal of 40").slide.as, "bar");
  assert.equal(one("set the goal for money to 30k by 31 January").slide.goal, 30000);
  assert.equal(one("set the goal for money to 30k by 31 January").slide.by, "2027-01-31");
  assert.equal(told("goal of 5", "b"), 'Try "make it green" or "goal of 15".');
  assert.equal(one("this week").slide.period, "week");
  assert.equal(one("show money this year").slide.period, "year");
  assert.equal(changed("this quarter")!.note, "Booked calls, this quarter.");
  assert.equal(one("rename it to Calls won").slide.title, "Calls won");
  assert.equal(one("rename money to revenue").slide.title, "Revenue");
  assert.equal(one("rename the countdown to the big move").slide.text, "The big move");
  assert.equal(one("call this slide Hello all", "c").slide.text, "Hello all");
  assert.equal("figure" in one("this week").slide, false);
  assert.equal("id" in one("this week").slide, false);
});

test("order and seconds", () => {
  assert.deepEqual(ask("put money first"), { do: "move", id: "d", to: 0, note: "Money is slide 1 now." });
  assert.deepEqual(ask("move it to the end"), { do: "move", id: "a", to: 3, note: "Booked calls is slide 4 now." });
  assert.deepEqual(ask("put money before the countdown"), { do: "move", id: "d", to: 1, note: "Money comes before countdown to the move." });
  assert.deepEqual(ask("put booked calls after money"), { do: "move", id: "a", to: 3, note: "Booked calls comes after money." });
  const all = changed("20 seconds")!;
  assert.deepEqual(all.changes.map((c) => c.slide.seconds), [20, 20, 20, 20]);
  assert.equal(all.note, "Each slide stays for 20 seconds.");
  assert.equal(changed("this one for 30 seconds", "c")!.changes.length, 1);
  assert.equal(one("show money for 2 minutes").slide.seconds, 120);
  assert.equal(one("show money for 1 second").slide.seconds, 5);
});

test("a customer's name is never filled in", () => {
  const no = "The TV never fills in a customer's name yet.";
  assert.equal(told("show customer names"), no);
  assert.equal(told("turn on the customer\u2019s names"), no);
  assert.equal(told("show names"), no);
});

test("what is not about the slides is left for an agent", () => {
  for (const t of [
    "", "why did booked calls fall?", "how many replies this month", "write an email to Sam", "add a task to call Sam",
    "delete the old invoices file", "remove this file from the project", "send money to Sam today", "call Sam to ask about the move",
    "wait 5 seconds and then email Sam", "make a plan for this week", "put the report in the shared folder", "undo the last commit",
    "make the website green", "text Sam that I am late",
  ]) assert.equal(ask(t), null, t);
  assert.deepEqual(ask("undo"), { do: "undo" });
});

test("while adding, a bare name that is no number says so", () => {
  assert.deepEqual(ask("refunds", "a", true), { do: "tell", note: 'No number is called "refunds".' });
});

/** An act that keeps what it was asked. */
const fake = (): { act: Act; calls: [string, unknown][] } => {
  const calls: [string, unknown][] = [];
  return { calls, act: async (name, input) => (calls.push([name, input]), name === "tv.add" ? { id: "new" } : { ok: true }) };
};
const run = async (text: string, at = "a") => {
  const f = fake();
  const done = await apply(ask(text, at)!, { slides, at, act: f.act, last: null });
  return { ...f, done };
};

test("an added slide goes after the one that is up, and undo takes it off", async () => {
  const { calls, done } = await run("add a clock", "b");
  assert.deepEqual(calls, [["tv.add", { slide: { kind: "clock" } }], ["tv.move", { id: "new", to: 2 }]]);
  assert.equal(done.note, "Clock: added.");
  assert.equal(done.show, "new");
  await done.undo!();
  assert.deepEqual(calls.at(-1), ["tv.remove", { id: "new" }]);
});

test("a change is made with tv.change, and undo puts the slide back", async () => {
  const { calls, done } = await run("make it green");
  const { id: _id, figure: _figure, ...was } = slides[0]!;
  assert.deepEqual(calls, [["tv.change", { id: "a", slide: { ...was, colour: "moss" } }]]);
  assert.equal(done.show, "a");
  await done.undo!();
  assert.deepEqual(calls.at(-1), ["tv.change", { id: "a", slide: was }]);
});

test("a removed slide comes back to its place", async () => {
  const { calls, done } = await run("remove the countdown");
  assert.equal(done.note, "Countdown to the move: removed.");
  await done.undo!();
  assert.deepEqual(calls, [
    ["tv.remove", { id: "b" }],
    ["tv.add", { slide: { kind: "countdown", text: "the move", date: "2027-02-05" } }],
    ["tv.move", { id: "new", to: 1 }],
  ]);
});

test("a moved slide can be moved back", async () => {
  const { calls, done } = await run("put money first");
  await done.undo!();
  assert.deepEqual(calls, [["tv.move", { id: "d", to: 0 }], ["tv.move", { id: "d", to: 3 }]]);
});

test("undo runs the last one; what only answers keeps it and acts on nothing", async () => {
  let back = 0;
  const last = async () => void back++;
  const f = fake();
  const on = { slides, at: "a", act: f.act };
  assert.deepEqual(await apply({ do: "undo" }, { ...on, last }), { note: "", undo: null });
  assert.equal(back, 1);
  assert.deepEqual(await apply({ do: "undo" }, { ...on, last: null }), { note: "Nothing to undo.", undo: null });
  assert.deepEqual(await apply({ do: "tell", note: "No." }, { ...on, last }), { note: "No.", undo: last });
  assert.deepEqual(await apply({ do: "show", id: "b", note: "There." }, { ...on, last }), { note: "There.", undo: last, show: "b" });
  assert.deepEqual(await apply({ do: "ask" }, { ...on, last }), { note: "", undo: last, adding: true });
  assert.deepEqual(f.calls, []);
});

test("the product and the sample answer the new names", async () => {
  assert.equal(maps.act!["tv.change"]!.cap, "tv.change");
  assert.equal(maps.get!["numbers.list"]!.cap, "numbers.list");
  assert.deepEqual(maps.get!["numbers.list"]!.out!({ numbers: [{ name: "replies", version: 1 }] }, {}), ["replies"]);
  const h = { invalidate: () => {}, now: () => 0 };
  const call = (name: string, input: unknown) => (sample[name] as (i: unknown, x: typeof h) => unknown)(input, h);
  assert.ok((call("numbers.list", {}) as string[]).includes("booked calls"));
  call("tv.change", { id: "s3", slide: { kind: "text", text: "Changed" } });
  const shown = call("tv.show", {}) as { slides: Slide[] };
  assert.equal(shown.slides.find((s) => s.id === "s3")?.text, "Changed");
});

test("a sentence meant for an agent does not go onto the wall", () => {
  const forAnAgent = [
    "Thank you, now email Jane Roe at Harbor Dental that her invoice is overdue",
    "thank you. Tell Bea she is not getting the raise",
    "Happy to pay Harbor Dental 5,000, please send it",
    "say to Sam that Harbor Dental has not paid",
    "welcome to the call, can you chase the invoice",
    "thank you so much for sorting the Harbor Dental invoice",
  ];
  for (const words of forAnAgent) assert.equal(ask(words), null, words);
});

test("a short greeting with nothing after it becomes a slide", () => {
  for (const words of ["Welcome Tidewater", "Congratulations Sam", "Happy birthday Bea!", "thank you team."])
    assert.equal(added(words)?.kind, "text", words);
});
