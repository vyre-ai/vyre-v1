// What cutHidden takes out of a text from outside, and what it must leave alone.
import test from "node:test";
import assert from "node:assert/strict";
import { cutHidden } from "./visible-text.ts";

test("everything that draws nothing goes", () => {
  for (const c of ["\u200b", "\u200d", "\u202e", "\u2066", "\ufeff", "\u00ad", "\u034f", "\u3164", "\u2800", "\ufe01", "\u180b", "\u{e0041}", "\u{e0100}", "\u{e01f0}", "\u0007", "\u001b"])
    assert.equal(cutHidden(`a${c}b`), "ab", c.codePointAt(0)!.toString(16));
});

test("every kind of line end is one, and tabs stay", () => assert.equal(cutHidden("a\r\nb\rc\u2028d\te"), "a\nb\nc\nd\te"));

test("emoji, Persian, Hindi and Thai stay whole", () => {
  for (const s of ["👩‍💻 ❤️ 1️⃣ 👍🏽", "👩🏽‍🚀", "می‌خواهم", "क्‍ष", "สวัสดี", "café"]) assert.equal(cutHidden(s), s);
});
