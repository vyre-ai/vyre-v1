// An agent's words that hold a fact from memory wait for a yes: the card says which fact, so the person can judge it.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { as, bot, parkInput } from "../fixtures/seed.ts";

const noteOf = async (over: Record<string, unknown>, id: string): Promise<string> => {
  const h = harness();
  await h.call("gate.park", parkInput({ decisionId: id, ...over }), as(bot));
  return JSON.stringify((h.callsTo("tasks.create")[0]!.input as { blocks: unknown }).blocks);
};

test("the card names the facts from memory, and without any it says what it always said", async () => {
  const named = await noteOf({ closedWords: true, closedFacts: ["The price for Zebrafish Corp is 4711 dollars."] }, "d_facts");
  assert.match(named, /not everyone can open.*From memory:.*Zebrafish Corp is 4711/);
  const plain = await noteOf({ closedWords: true }, "d_plain");
  assert.match(plain, /not everyone can open/);
  assert.doesNotMatch(plain, /From memory/);
});
