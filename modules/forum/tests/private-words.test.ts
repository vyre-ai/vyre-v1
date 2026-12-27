// What a person typed in private is not repeated word for word in a post others read.
import test from "node:test";
import assert from "node:assert/strict";
import { repeats } from "../private-words.ts";

const SAID = "Between us, the Hargrove offer drops to forty thousand if they stall past Friday.";

test("eight words in a row from a private line are a repeat, however they are written", () => {
  assert.equal(repeats("Note: the hargrove offer drops to FORTY thousand, if they stall past Friday", [SAID]), true);
});

test("the same facts in other words, or a short phrase, are not", () => {
  assert.equal(repeats("Hargrove may get a lower offer after Friday.", [SAID]), false);
  assert.equal(repeats("The Hargrove offer drops to what we agreed.", [SAID]), false);
});

test("a short piece, such as a topic's name, is a repeat from five words", () => {
  assert.equal(repeats("I am ill and leave", ["I am ill and leave in March"], 5), true);
  assert.equal(repeats("Leave plans for March", ["I am ill and leave in March"], 5), false);
});
