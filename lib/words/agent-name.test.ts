import { test } from "node:test";
import assert from "node:assert/strict";
import { agentOfName, assistantName, markedAgent, namesItsPerson, looksLikeDescription, shortName, suggestName } from "./agent-name.ts";

test("a person's Assistant is named by their first name, the way the agents module names it; an outside agent is credited to its person", () => {
  assert.equal(assistantName("Maya Lin"), "Maya’s Assistant");
  assert.equal(assistantName("james Moss"), "James’ Assistant");
  assert.equal(assistantName(""), "Assistant");
  assert.equal(agentOfName("Maya Lin", "assistant"), "Maya’s Assistant");
  assert.equal(agentOfName("Maya Lin", "outside"), "Maya Lin (Agent)");
});

test("an agent is marked once: a name that already says whose agent it is gets nothing more", () => {
  assert.equal(markedAgent("Dex"), "Dex (Agent)");
  assert.equal(markedAgent("Maya’s Assistant"), "Maya’s Assistant");
  assert.equal(markedAgent("Maya Lin (Agent)"), "Maya Lin (Agent)");
  assert.ok(namesItsPerson("Assistant"));
  assert.ok(!namesItsPerson("Dex"));
});

test("a cut name never splits a word", () => {
  assert.equal(shortName("Use for recording transactions, reconciling accounts", 24), "Use for recording");
  assert.equal(shortName("Bookkeeper", 14), "Bookkeeper");
  assert.equal(shortName("Supercalifragilistic", 10), "");
});

test("the name offered is the job's word, else a given name, and never one in use", () => {
  const long = "Use for recording transactions, reconciling accounts and keeping the books";
  assert.equal(suggestName(long, []), "Bookkeeper");
  assert.equal(suggestName(long, ["bookkeeper"]), "Bookkeeper 2");
  assert.equal(suggestName("A hand with everything", ["Nova"]), "Juniper");
});

test("a description cut into a name is told apart from a name a person chose", () => {
  const about = "Use for recording transactions, reconciling accounts and keeping the books";
  assert.equal(looksLikeDescription("Use for recording transactions, reconciling accounts and kee", about), true);
  assert.equal(looksLikeDescription("Maya's Assistant", about), false);
  assert.equal(looksLikeDescription("Dex", "Dex sorts the inbox"), false);
  assert.equal(looksLikeDescription("The Night Desk of Harbour and Sons", about), false); // long, and chosen on purpose
});
