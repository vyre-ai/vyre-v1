// Which emoji move how, and when a message is only emoji.
import test from "node:test";
import assert from "node:assert/strict";
import { bubble, onlyEmoji } from "./emoji.ts";
import { textOf } from "./vnode.ts";

const PARTY = "\u{1F389}", HEART = "\u2764\uFE0F", FIREWORKS = "\u{1F386}", FAMILY = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}", THAI = "\u{1F1F9}\u{1F1ED}", WAVE = "\u{1F44B}\u{1F3FD}";
const signs = (text: string) => bubble(text).children.flatMap((c) => (typeof c === "string" ? [] : [[textOf(c), c.cls]]));

test("a message of only emoji is large, and each one has its own movement", () => {
  const b = bubble(`${PARTY} ${HEART} ${FIREWORKS}`);
  assert.equal(b.cls, "bub big");
  assert.deepEqual(signs(`${PARTY} ${HEART} ${FIREWORKS}`), [[PARTY, "rm-emo pop"], [HEART, "rm-emo beat"], [FIREWORKS, "rm-emo glow"]]);
});

test("signs made of several parts stay one", () => {
  assert.deepEqual(signs(FAMILY + THAI + WAVE).map(([t]) => t), [FAMILY, THAI, WAVE]);
});

test("words, numbers and an empty message are never large, and no word is lost", () => {
  for (const text of ["", "  ", "12", "#1", "Done " + PARTY]) assert.equal(onlyEmoji(text), false, text);
  assert.equal(textOf(bubble(`Done ${PARTY}, see https://vyre.run now`)), `Done ${PARTY}, see https://vyre.run now`);
});
