import { test } from "node:test";
import assert from "node:assert/strict";
import { ideasHtml } from "./ideas.ts";

const one = (url?: string): string => ideasHtml({ available: true, on: true, ideas: [{ ideaId: "ida_1", text: "Closed Friday.", why: "Your visa run.", ...(url ? { url } : {}) }] });

test("a link says which website it opens", () => {
  assert.match(one("https://vyre-billing.evil.test/pay"), />Open vyre-billing\.evil\.test<\/a>/);
  assert.match(one("https://vyre.run@evil.test/x"), />Open evil\.test<\/a>/);
});

test("only a normal web link is shown", () => {
  for (const url of ["javascript:alert(1)", "data:text/html,x", "//evil.test", "https://"]) assert.doesNotMatch(one(url), /<a /, url);
});

test("before it is turned on, it says the topic that leaves can be personal", () => {
  assert.match(ideasHtml({ available: true, on: false, ideas: [] }, { sure: true }), /can be personal/);
});

const three = ["a", "b", "c"].map((k) => ({ ideaId: `ida_${k}`, text: `Idea ${k}.`, why: "Why." }));

test("Home shows one idea and says how many more there are, so the projects below stay in view", () => {
  const closed = ideasHtml({ available: true, on: true, ideas: three });
  assert.match(closed, /Idea a\./);
  assert.doesNotMatch(closed, /Idea b\./);
  assert.match(closed, />2 more<\/span>/);
  const opened = ideasHtml({ available: true, on: true, ideas: three }, { all: true });
  for (const t of [/Idea a\./, /Idea b\./, /Idea c\./, />Show less<\/button>/, />Turn off<\/button>/]) assert.match(opened, t);
});

test("with a single idea, turning it off is one press away", () => {
  const only = ideasHtml({ available: true, on: true, ideas: three.slice(0, 1) });
  assert.doesNotMatch(only, /data-idea="all"(?! class="id-solo")/);
  assert.match(only, />Turn off<\/button>/);
});
