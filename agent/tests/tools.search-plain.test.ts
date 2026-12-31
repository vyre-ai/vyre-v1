// What a person asks for in plain words must find the tool that does it (ticket 721). Each line was a real miss when it was added.
import test from "node:test";
import assert from "node:assert/strict";
import { generatedCatalog } from "../src/tools/generated-catalog.ts";
import { searchTools } from "../src/tools/search.ts";

const ASKED: ReadonlyArray<readonly [string, string]> = [
  ["get back the chat I deleted", "threads_restore"],
  ["undo deleting a note", "notes_restore"],
  ["bring back a deleted automation", "automations_undelete"],
  ["why did my automation not run", "automations_why_not"],
  ["what stage is this customer at", "journeys_where"],
  ["how did this record look last month", "records_as_of"],
  ["hang up the call", "telephony_hangup"],
];

test("a plain request finds the tool that does it, in the first five", () => {
  const all = generatedCatalog().catalog.all;
  const missed = ASKED.filter(([q, name]) => !searchTools(all, q, 5).some((t) => t.name === name)).map(([q, name]) => `${q} -> ${name}`);
  assert.deepEqual(missed, []);
});
