// The older project on GitHub will be closed: a link to it would show "not found" to the person who is asked to agree.
import assert from "node:assert/strict";
import { test } from "node:test";
import { TERMS_HTML } from "./terms-text.ts";

test("the source, the licence and the place to report a problem are in the project our releases come from", () => {
  const to = [...TERMS_HTML.matchAll(/github\.com\/[\w.-]+\/[\w.-]+/g)].map((m) => m[0]);
  assert.ok(to.length >= 3, String(to.length));
  assert.deepEqual([...new Set(to)], ["github.com/vyre-ai/vyre-v1"]);
});
