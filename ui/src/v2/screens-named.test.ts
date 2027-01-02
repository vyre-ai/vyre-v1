import assert from "node:assert/strict";
import test from "node:test";
import { screensNamed } from "./screens-named.ts";

const ids = (q: string) => screensNamed(q).map((h) => h.id);

test("a screen is found by the start of its name, and not by one letter", () => {
  assert.deepEqual(ids("Web"), ["sites"]);
  assert.deepEqual(ids(" forms "), ["forms"]);
  assert.deepEqual(ids("ap"), ["apps"]);
  assert.deepEqual(ids("a"), []);
  assert.deepEqual(ids("invoice"), []);
});
