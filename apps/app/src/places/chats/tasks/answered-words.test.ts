import test from "node:test";
import assert from "node:assert/strict";
import { answeredWords } from "./model.ts";

test("an answered question shows the words that were chosen or typed, never how they are kept", () => {
  const options = [{ key: "usr_1", label: "Give it to Sam" }];
  assert.equal(answeredWords('{"keys":["usr_1"]}', options), "Give it to Sam");
  assert.equal(answeredWords('"On Friday"', options), "On Friday");
  assert.equal(answeredWords("On Friday", options), "On Friday");
});
