import { test } from "node:test";
import assert from "node:assert/strict";
import { dropProgress } from "./progress-words.ts";

const turn = (parts: string[]) => {
  const cuts: number[] = [];
  let text = "";
  for (const p of parts) {
    if (text !== "") {
      text += "\n\n";
      cuts.push(text.length - 2);
    }
    text += p;
  }
  return { text, cuts };
};
const answer = "Here is what I found. ".repeat(12).trim();

test("lines said on the way go, the answer and what was found stay", () => {
  const { text, cuts } = turn(["Now I\x27m checking the form.", "The site asks for a phone number.", "Let me try the search box.", answer]);
  assert.equal(dropProgress(text, text, cuts), `The site asks for a phone number.\n\n${answer}`);
});

test("nothing goes when no full answer follows, when there was no step, or from the answer itself", () => {
  const short = turn(["Now I\x27m checking the form.", "Done."]);
  assert.equal(dropProgress(short.text, short.text, short.cuts), short.text);
  assert.equal(dropProgress("Now I am sure.", "Now I am sure.", []), "Now I am sure.");
  const own = turn(["x", `Now the answer.\n\n${answer}`]);
  assert.equal(dropProgress(own.text, own.text, own.cuts), own.text);
});
