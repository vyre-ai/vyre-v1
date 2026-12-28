// A saved pass belongs to one test file. Two tests that depend on the same files must never share it: the pass of one would show the other as green though it never ran.
import test from "node:test";
import assert from "node:assert/strict";
import { cacheKey, closure } from "./lib/graph.mjs";

const env = { node: "v1", runner: "1", tag: "ci" };
const files: Record<string, string> = { "m/a.test.ts": "a", "m/b.test.ts": "b", "m/impl.ts": "code" };
const read = (f: string): string => files[f]!;
// both tests name their own folder, so each depends on all of it, the other test too
const all = new Set(Object.keys(files));
const fwd = new Map([
  ["m/a.test.ts", all],
  ["m/b.test.ts", all],
]);

test("two tests that depend on exactly the same files have their own saved pass", () => {
  assert.deepEqual(closure("m/a.test.ts", fwd), closure("m/b.test.ts", fwd));
  assert.notEqual(cacheKey("m/a.test.ts", fwd, read, env), cacheKey("m/b.test.ts", fwd, read, env));
});

test("the same test with the same files finds its pass again, and a changed file drops it", () => {
  const key = cacheKey("m/a.test.ts", fwd, read, env);
  assert.equal(cacheKey("m/a.test.ts", fwd, read, env), key);
  const changed = (f: string): string => (f === "m/impl.ts" ? "other code" : read(f));
  assert.notEqual(cacheKey("m/a.test.ts", fwd, changed, env), key);
});
