import test from "node:test";
import assert from "node:assert/strict";
import { askVerb, asQuestion } from "./ask-title.ts";

test("a request\x27s title is a question the person can answer", () => {
  assert.equal(asQuestion("Dex wants to report on a goal"), "Let Dex report on a goal?");
  assert.equal(asQuestion("Anna\x27s Assistant wants to send an email"), "Let Anna\x27s Assistant send an email?");
});

test("words that already ask, or ask for something else, stay as they are", () => {
  for (const line of ["Send a request to an outside address?", "Dex asks you to: send the invoices", "Dex asks: who may see this"]) assert.equal(asQuestion(line), line);
});

test("the two buttons say the verb and Don't; where there is no verb they stay as they were", () => {
  assert.equal(askVerb("Mira wants to create a file"), "Create");
  assert.equal(askVerb("Mira wants to send \"News\" to dana@x.example."), "Send");
  assert.equal(askVerb("Mira wants to do a step"), null, "\"Do\" says nothing about what happens");
  assert.equal(askVerb("A request"), null);
});
