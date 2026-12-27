// A fact Memory hands to an agent is something the agent has read, as much as a file it opened. Written on a page somebody else can open, it waits for its person.
// For a guest a private fact always waits, a company fact only when its own words or numbers stand in the page. For a colleague a private fact waits only with its own words or numbers in the page.
import test from "node:test";
import assert from "node:assert/strict";
import { FACT, world } from "./handed-facts-kit.ts";

test("a company fact written on a guest's page waits, and the question names the fact", { timeout: 120_000 }, async (t) => {
  const { thread, holds, write, read, card } = await world(t, "space");
  await write(`<p>${FACT}</p>`);
  assert.doesNotMatch(await read(), /4711/, "Tess can not read the company's price");
  assert.equal(holds(thread).length, 1, "it asks once");
  assert.match(await card(), /Zebrafish/, "the card names the fact");
});

test("the number of a company fact alone is enough to wait", { timeout: 120_000 }, async (t) => {
  const { thread, holds, write, read } = await world(t, "space");
  await write("<p>You pay 4711 from May.</p>");
  assert.doesNotMatch(await read(), /4711/);
  assert.equal(holds(thread).length, 1);
});

test("a company fact that is not on the page brings no question", { timeout: 120_000 }, async (t) => {
  const { thread, holds, write, read } = await world(t, "space");
  await write("<p>We are open on Monday.</p>");
  assert.match(await read(), /open on Monday/);
  assert.deepEqual(holds(thread), []);
});

test("after a private fact was handed over, a guest's page always waits", { timeout: 120_000 }, async (t) => {
  const { thread, holds, write, read } = await world(t, "person");
  await write("<p>That customer pays a little under five thousand.</p>");
  assert.doesNotMatch(await read(), /five thousand/, "also in other words");
  assert.equal(holds(thread).length, 1);
});

test("a private fact written on a colleague's page waits", { timeout: 120_000 }, async (t) => {
  const { thread, holds, write, read } = await world(t, "person", "usr_noah");
  await write(`<p>${FACT}</p>`);
  assert.doesNotMatch(await read(), /4711/, "Noah can not read Olivia's private fact");
  assert.equal(holds(thread).length, 1);
});

test("a private fact that is not on a colleague's page brings no question", { timeout: 120_000 }, async (t) => {
  const { thread, holds, write, read } = await world(t, "person", "usr_noah");
  await write("<p>We are open on Monday.</p>");
  assert.match(await read(), /open on Monday/);
  assert.deepEqual(holds(thread), []);
});
