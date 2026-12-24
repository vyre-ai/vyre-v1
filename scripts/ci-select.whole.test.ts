import test from "node:test";
import assert from "node:assert/strict";
import { select } from "./ci-select.mjs";

const FILES: Record<string, string> = {
  "a/one.ts": "export const one = 1;",
  "a/one.test.ts": 'import { one } from "./one.ts"; one;',
  "b/two.test.ts": "2;",
  "b/tmp.test.ts": 'readdirSync("/tmp/x");',
  "scripts/count.test.ts": "readdirSync(new URL('..', import.meta.url));",
  "docs/note.md": "words",
};
const pick = (changed: string[]): string[] =>
  select({ changed, tracked: new Set(Object.keys(FILES)), read: (f: string) => FILES[f] ?? "" }).files;

test("a test that reads all of the code runs with every change to code: no import shows what it depends on", () => {
  assert.deepEqual(pick(["a/one.ts"]), ["a/one.test.ts", "scripts/count.test.ts"]);
});

test("a change to words alone does not start it", () => {
  assert.deepEqual(pick(["docs/note.md"]), []);
});
