// The hold phrases: one phrase per capability. A key written twice is silently won by the later one, which once put the old "Talk" wording over the "Voice" one.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { HOLD_PHRASES } from "../lib/hold-phrases.ts";
import { holdSentence, holdTitle } from "../lib/hold-words.ts";
import { wantsLine } from "../ui/src/v2/room/held.ts";

test("no capability has two phrases in the table, and Voice is not called Talk", () => {
  const src = fs.readFileSync(new URL("../lib/hold-phrases.ts", import.meta.url), "utf8");
  const keys = [...src.matchAll(/"([a-z0-9_]+(?:\.[a-z0-9_]+)+)":\s*"/g)].map((m) => m[1]!);
  const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
  assert.deepEqual(dup, []);
  assert.match(HOLD_PHRASES["talk.space.configure"]!, /Voice/);
});

test("an old request for something Vyre no longer does still reads as words", () => {
  const cap = "files.share_external";
  assert.equal(wantsLine("Assistant", cap), "Assistant wants to share a file with someone outside the Space");
  assert.equal(holdTitle(cap, {}), "Share a file with someone outside the Space");
  assert.match(holdSentence("Assistant", cap, {}), /share a file with a link for someone outside the Space/);
});
