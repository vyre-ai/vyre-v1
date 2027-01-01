// The phone draws the room's own approval card, so a card button the phone has no way for does nothing there: it once sent the email and saved no rule.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { maps } from "./live.ts";

test("every call the approval card can make has its way on the phone", () => {
  const files = ["card.ts", "asks.ts", "chrome-card.ts", "job-card.ts"];
  const calls = new Set<string>();
  let read = 0;
  for (const f of files) {
    let text = "";
    try {
      text = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../room", f), "utf8");
    } catch {
      continue;
    }
    read++;
    for (const m of text.matchAll(/\.act\(\s*"(room\.[a-z._-]+)"/g)) calls.add(m[1]!);
  }
  assert.ok(read >= 3 && calls.has("room.allow.set"), "the card's files are where this test looks");
  assert.deepEqual([...calls].filter((c) => !(c in (maps.act ?? {}))), []);
});
