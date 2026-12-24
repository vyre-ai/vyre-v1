import { test } from "node:test";
import assert from "node:assert/strict";
import { who } from "./threads.ts";

test("a real agent on the phone has its face, not a letter", () => {
  const html = who("agt_01abc", 22);
  assert.match(html, /<svg/);
  assert.doesNotMatch(html, />A<\/span>/);
});

test("a person is not drawn as an agent", () => {
  assert.doesNotMatch(who("usr_01abc", 22), /data-agent/);
});
