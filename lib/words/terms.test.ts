import test from "node:test";
import assert from "node:assert/strict";
import { TERMS, decisionOf, refusal } from "./terms.ts";

test("no word in the table is forbidden for the thing it names, and one screen word never has two code words", () => {
  const code = new Map<string, string>();
  for (const [name, t] of Object.entries(TERMS)) {
    assert.ok(!(t.never as readonly string[]).includes(t.screen), `${name} forbids its own word`);
    assert.equal(code.get(t.screen) ?? t.code, t.code, `"${t.screen}" has two code words`);
    code.set(t.screen, t.code);
  }
});

test("a pressed button means the same with its word of today and its word of before", () => {
  assert.equal(decisionOf("Allow"), "allow");
  for (const no of ["Don't allow", "Don\u2019t allow", " don't ALLOW ", "Deny", "deny"]) assert.equal(decisionOf(no), "deny", no);
});

test("a word that decides nothing is never taken for a yes or a no", () => {
  for (const w of ["", "Open", "Allowed", "Always allow", "Don't", "Not now", "constructor", "Go ahead"]) assert.equal(decisionOf(w), undefined, w);
});

test("the no beside an act names the act", () => assert.equal(refusal("send"), "Don't send"));
