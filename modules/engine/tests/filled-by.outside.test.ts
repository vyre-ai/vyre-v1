// What an agent outside Vyre is told about a message: whose it is, and whether that person wrote it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { AUTOMATION, outsideAsk } from "../filled-by.ts";

test("an automation's words reach an outside agent for the automation's person, and say that this person did not write them", () => {
  assert.deepEqual(outsideAsk({ asker: AUTOMATION, job: "usr_olivia" }), {
    asker: "usr_olivia",
    title: "A message from an automation, not written by the person",
  });
});

test("a person's own message to an outside agent stays theirs", () => {
  assert.deepEqual(outsideAsk({ asker: "usr_olivia" }), { asker: "usr_olivia", title: "A message for you" });
});
