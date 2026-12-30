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

test("at work it says what is read, and that no AI is used and nothing leaves", () => {
  const work = ideasHtml({ available: true, work: true, on: false, ideas: [] }, { sure: true });
  assert.match(work, /your own tasks and meetings here/);
  assert.match(work, /No AI account is used and nothing leaves Vyre/);
  assert.doesNotMatch(work, /search service/);
});

test("at work the first offer names no agent, since none reads anything there", () => {
  const work = ideasHtml({ available: true, work: true, on: false, ideas: [] });
  assert.match(work, /Vyre can tell you each day what needs you here\./);
  assert.doesNotMatch(work, /agent/i);
  assert.match(ideasHtml({ available: true, on: false, ideas: [] }), /Your agent can look ahead/);
});

test("a line at work is plain words: a title written as a link is not one", () => {
  const html = ideasHtml({ available: true, work: true, on: true, ideas: [{ ideaId: "ida_w", text: "Late: <a href=x>pay</a>.", why: "From your tasks." }] });
  assert.doesNotMatch(html, /<a /);
  assert.match(html, /&lt;a href=x&gt;/);
});
