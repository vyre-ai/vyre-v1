// The words on a card about something private: who read it, who will be able to read the result, and nothing a new person would not know.
import test from "node:test";
import assert from "node:assert/strict";
import { closedNote } from "../closed-note.ts";

test("names the agent and the other readers, and not the person answering", () => {
  assert.equal(closedNote("Cy", ["You", "Sam", "Lee"]), "Cy read something private, and this may repeat some of it. It can be read by Sam and Lee. Allow it only if you are fine with them reading it.");
});

test("says so when nobody worked out the readers, or the look failed", () => {
  assert.match(closedNote("Cy", undefined), /Allow it only if you are fine with everyone who can see it reading it\.$/);
  assert.match(closedNote("Cy", ["people we could not check just now"]), /We could not check who will see it\./);
});
