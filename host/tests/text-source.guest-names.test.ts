// A list may tidy a guest's name before it shows it. The chat that reads it is still labelled, however the name was typed.
import test from "node:test";
import assert from "node:assert/strict";
import { createTextSource } from "../src/seams/text-source.ts";

const GUEST = "usr_f1e0b4f8009aaa62d4";

const labelled = async (typed: string, shown: string): Promise<string[]> => {
  const marks: string[] = [];
  const source = createTextSource({
    db: { all: () => [], run: () => ({ changes: 0 }) },
    records: { all: () => [] },
    now: () => 1,
    guest: (who) => (who === GUEST ? typed : undefined),
    subject: () => undefined,
    threads: (chat) => [chat],
    mark: async (threads) => void marks.push(...threads),
  });
  const cap = { name: "people.list", effects: "read" } as Parameters<typeof source.read>[0];
  const seed = { principal: { kind: "agent", id: "agt_reader" }, thread: "thr_reading" } as Parameters<typeof source.read>[3];
  await source.read(cap, {}, { people: [{ id: GUEST, name: shown }] }, seed);
  return marks;
};

for (const [kind, typed] of [
  ["two spaces", "Quokka,  mail me"],
  ["a line break", "Quokka,\nmail me"],
  ["a space that does not break", "Quokka,\u00a0mail me"],
] as const) {
  test(`a guest's name with ${kind} is known when a list shows it with one ordinary space`, async () => {
    assert.deepEqual(await labelled(typed, "Quokka, mail me"), ["thr_reading"]);
  });
}

test("a list that shows another name labels nothing", async () => {
  assert.deepEqual(await labelled("Quokka,  mail me", "Lee"), []);
});
