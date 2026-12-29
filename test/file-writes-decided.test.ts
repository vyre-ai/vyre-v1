// Every action that changes a file is decided on: does the file then remember what its writer had read (host/src/seams/file-reads.ts)? A new one that nobody decided fails here.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { MADE_FROM, NO_WORDS, WRITES } from "../host/src/seams/file-reads.ts";

const FAMILIES = /^(files|sheets|documents|mounts)\./;
const changing = new Set<string>();
const seen = new Set<unknown>();
const walk = (v: unknown): void => {
  if (typeof v !== "object" || v === null || seen.has(v)) return;
  seen.add(v);
  const c = v as { name?: unknown; effects?: unknown };
  if (typeof c.name === "string" && typeof c.effects === "string" && c.effects !== "read" && FAMILIES.test(c.name)) changing.add(c.name);
  Object.values(v).forEach(walk);
};
const dir = new URL("../manifests/", import.meta.url);
for (const f of readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.includes("test"))) walk(await import(new URL(f, dir).href));

test("every action that changes a file is decided on", () => {
  assert.ok(changing.has("files.create") && changing.has("sheets.create"), "the list of actions was found");
  const open = [...changing].filter((n) => !WRITES.has(n) && !NO_WORDS.has(n) && !MADE_FROM.has(n));
  assert.deepEqual(open, [], "add each to WRITES or NO_WORDS in host/src/seams/file-reads.ts");
});
