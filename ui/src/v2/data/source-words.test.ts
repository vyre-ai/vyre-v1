import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { maps } from "./live.ts";

test("a change an automation made says so, in the word people see elsewhere", () => {
  const out = maps.get!["data.source"]!.out!({ source: { kind: "automation", actor: "usr_1" } }, { table: "t", row: { id: "r" }, key: "k" }) as { lines: string[] };
  assert.match(out.lines[0]!, /^Moved by an automation, by /);
});

test("no page line still calls an automation a loop", () => {
  for (const f of ["../settings/parts-pages.ts", "../start/parts-views.ts"]) {
    const src = readFileSync(new URL(f, import.meta.url), "utf8");
    assert.doesNotMatch(src, /loops wait|loops to |loops, roles|\d loops/);
  }
});
