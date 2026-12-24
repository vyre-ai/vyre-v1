// Half an emoji in an answer makes a phone refuse the whole answer, so no text is cut through one and none is sent.
import test from "node:test";
import assert from "node:assert/strict";
import { cut, wholeJson } from "../whole-text.ts";

/** Any half of an emoji without its other half. */
const HALF = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

test("a long text is cut before an emoji, never through it", () => {
  assert.equal(cut("short", 10), "short");
  assert.equal(cut("0123456789a", 10), "012345678…");
  for (let before = 0; before < 14; before += 1) {
    const out = cut(`${"a".repeat(before)}\u{1F600}\u{1F600}${"b".repeat(12)}`, 12);
    assert.doesNotMatch(out, HALF, `${before} letters before it`);
    assert.ok(out.length <= 12 && out.length >= 11 && out.endsWith("…"));
  }
});

test("half an emoji is sent as a sign a phone can read, and everything else as it was", () => {
  const sent = wholeJson({ list: ["a\ud83d", "\ude00b", "\udc00\ud800"], ["key\ud83d"]: 1 });
  assert.doesNotMatch(sent, /\\ud[89a-f]/);
  assert.deepEqual(JSON.parse(sent), { list: ["a\ufffd", "\ufffdb", "\ufffd\ufffd"], ["key\ufffd"]: 1 });
  // somebody typed a backslash and the letters: that is their text
  for (const fine of ["\u{1F600} hi", "\\ud83d", "\\\\ud83d", "a\\", "\u2028\"\n"]) {
    assert.equal(wholeJson([fine]), JSON.stringify([fine]));
    assert.deepEqual(JSON.parse(wholeJson([fine, "\ud83d"])), [fine, "\ufffd"]);
  }
  assert.equal(wholeJson(undefined), undefined);
});
