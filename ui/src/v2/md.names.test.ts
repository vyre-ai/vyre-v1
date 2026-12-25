// A name an agent writes as [[Name|id]] reads as the name, never the code, and opens the thing where the screen can.
import test from "node:test";
import assert from "node:assert/strict";
import { mdHtml, mdNodes, opensAs } from "./md.ts";

const flat = (n: unknown): string => JSON.stringify(n);

test("[[Name|id]] shows the name and no code", () => {
  const html = mdHtml("I made the task [[Call the bank|tsk_ai90y9vhfr696h]] and the event [[Lunch|cev_01jabcdefgh]].");
  assert.ok(html.includes("Call the bank") && html.includes("Lunch"));
  assert.ok(!html.includes("tsk_") && !html.includes("cev_"), "no code on screen");
});

test("in a chat the name of a thing with a window is a press that opens it", () => {
  const out = flat(mdNodes("See [[Call the bank|tsk_ai90y9vhfr696h]].", { open: true }));
  assert.ok(out.includes('"open-ref"') && out.includes("tsk_ai90y9vhfr696h") && out.includes('"Call the bank"'));
  const nothing = flat(mdNodes("See [[Lunch|cev_01jabcdefgh]].", { open: true }));
  assert.ok(!nothing.includes("open-ref"), "nothing here opens an event yet: the name alone");
  assert.equal(opensAs("tsk_ai90y9vhfr696h"), "task");
  assert.equal(opensAs("Call the bank"), null);
});

test("a wiki link with words of its own still shows them", () => {
  assert.ok(mdHtml("[[Onboarding|how we start]]").includes("how we start"));
});
