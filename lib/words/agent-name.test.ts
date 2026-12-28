import { test } from "node:test";
import assert from "node:assert/strict";
import { agentOfName, assistantName, markedAgent, namesItsPerson, looksLikeDescription, namedIn, shortName, suggestName } from "./agent-name.ts";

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

test("the name offered is the job's word, else a short drafted role, else nothing, and never one of ours or one in use", () => {
  const long = "Use for recording transactions, reconciling accounts and keeping the books";
  assert.equal(suggestName(long, []), "Bookkeeper");
  assert.equal(suggestName(long, ["bookkeeper"]), "Bookkeeper 2");
  assert.equal(suggestName("A hand with everything", []), "");
  assert.equal(suggestName("A hand with everything", [], "all-rounder"), "All-rounder");
  assert.equal(suggestName("A hand with everything", ["All-rounder"], "all-rounder"), "");
  assert.equal(suggestName("A hand with everything", [], "Looks after all the odd jobs"), "");
  assert.equal(suggestName(long, ["bookkeeper", "bookkeeper 2", "bookkeeper 3"]), "");
});

test("a description cut into a name is told apart from a name a person chose", () => {
  const about = "Use for recording transactions, reconciling accounts and keeping the books";
  assert.equal(looksLikeDescription("Use for recording transactions, reconciling accounts and kee", about), true);
  assert.equal(looksLikeDescription("Maya's Assistant", about), false);
  assert.equal(looksLikeDescription("Dex", "Dex sorts the inbox"), false);
  assert.equal(looksLikeDescription("The Night Desk of Harbour and Sons", about), false); // long, and chosen on purpose
});

test("a job that only writes, reports or keeps papers along the way is not named a writer, an analyst or a lawyer", () => {
  const flats = "Someone to help with my rental flats: write to the tenants, keep the contracts and report repairs";
  assert.equal(suggestName(flats, []), "Rent helper");
  assert.equal(suggestName(`${flats} Helps with writing listings`, ["rent helper"]), "Rent helper 2");
  assert.equal(suggestName("Someone to help me move house and write to the movers", []), "");
  assert.equal(suggestName("Water the plants and report what is dry", []), "");
  assert.equal(suggestName("Someone to write our blog", []), "Writer");
  assert.equal(suggestName("A bookkeeper for the rental flats", []), "Bookkeeper");
});

test("a job line that says what the agent does is never offered as its name", () => {
  for (const line of ["Waters plants", "Does taxes", "Plans trips"]) assert.equal(suggestName(line, [], line), "");
  assert.equal(suggestName("A hand with everything", [], "Gardener"), "Gardener");
});

test("a job title whose first word ends in s is still offered as a name", () => {
  for (const title of ["Sales rep", "News editor", "Press officer"]) assert.equal(suggestName("A hand with everything", [], title), title);
});

test("a name written in the description is the name, and a word that is not a name is left alone", () => {
  assert.equal(namedIn("a developer named Rio"), "Rio");
  assert.equal(namedIn("a developer named rio to look after our website"), "Rio");
  assert.equal(namedIn("Someone called Mary Jane who does the books"), "Mary Jane");
  assert.equal(namedIn("a bookkeeper, call her Ada."), "Ada");
  assert.equal(namedIn("a helper named 'Night Desk'"), "Night Desk");
  assert.equal(namedIn("Someone who keeps the named ranges in our spreadsheets"), "");
  assert.equal(namedIn("Someone to follow up cold called leads"), "");
  assert.equal(namedIn("A developer to support the dev team"), "");
});
