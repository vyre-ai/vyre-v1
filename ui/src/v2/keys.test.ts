// The Enter that only picks a word sends nothing, however the browser reports it.
import assert from "node:assert/strict";
import test from "node:test";
import { picksAWord } from "./keys.ts";

test("Chrome says composing, Safari says key 229, a plain Enter is neither", () => {
  assert.equal(picksAWord({ isComposing: true, keyCode: 13 }), true);
  assert.equal(picksAWord({ isComposing: false, keyCode: 229 }), true);
  assert.equal(picksAWord({ isComposing: false, keyCode: 13 }), false);
});
