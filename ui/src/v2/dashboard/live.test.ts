// What the numbers engine answers, as the page reads it.
import test from "node:test";
import assert from "node:assert/strict";
import { maps } from "./live.ts";

test("a meaning waiting for approval reaches the page from the engine\x27s list of suggestions", () => {
  const out = maps.get["dashboard.numbers"]!.out!;
  const waiting = { suggestionId: "s1", sentence: "A customer who sends us others", rule: { kind: "typed" }, by: "agent_leads", at: "2026-12-22T03:00:00Z" };
  const got = out({ numbers: [{ name: "partners", version: 0, suggestions: [waiting] }, { name: "fees", version: 1 }] }) as Array<{ suggested?: { suggestionId: string } }>;
  assert.equal(got[0]!.suggested?.suggestionId, "s1");
  assert.equal(got[1]!.suggested, undefined);
});
