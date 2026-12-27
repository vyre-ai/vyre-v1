// The card a person answers before an agent's post or reply is read by others holds every word of it (guard, 27 Dec: it stopped after 400 letters, and the rest went out unseen).
import assert from "node:assert/strict";
import { test } from "node:test";
import { askBlocks } from "../projections.ts";

const long = "word ".repeat(900) + "LAST";

for (const [capName, extra] of [["forum.post", {}], ["forum.reply", { postId: "pst_1" }]] as const)
  test(`the card of ${capName} holds long words to their end and names who it calls`, () => {
    const input = { ...extra, body: long, more: long + " AGAIN", mentions: [{ kind: "agent", id: "agt_scout" }] };
    const blocks = askBlocks({ act: "act_1", what: "Post this in the Forum, for everyone who works here", agentName: "Mia", capName, input, calls: ["Scout (agent)"] });
    const rows = (blocks.find((b) => b.type === "table")!.data as { rows: [string, string][] }).rows;
    assert.deepEqual(rows, [["Post", long], ["Longer part", long + " AGAIN"], ["Calls", "Scout (agent)"]]);
  });

test("the card of any other ask holds a long value to its end, with hidden characters written out", () => {
  const blocks = askBlocks({ act: "act_1", what: "Add a note", agentName: "Mia", capName: "crm.note", input: { text: long + "\u202e", nested: { note: long } } });
  const rows = (blocks.find((b) => b.type === "table")!.data as { rows: [string, string][] }).rows;
  assert.deepEqual(rows, [["text", long + "\\u202e"], ["nested note", long]]);
});

test("an ask whose whole input is one long text holds it to its end, and a field name can not forge a line", () => {
  const rows = (input: unknown): [string, string][] => (askBlocks({ act: "act_1", what: "Add a note", agentName: "Mia", capName: "crm.note", input }).find((b) => b.type === "table")!.data as { rows: [string, string][] }).rows;
  assert.deepEqual(rows(long + "\u202e"), [["input", long + "\\u202e"]]);
  assert.deepEqual(rows({ values: { "no\u202ete\nAsked by": "x" } }), [["values no\\u202ete\\u000aAsked by", "x"]]);
});

test("a value that is also the name of a built-in shows as itself, with and without names to swap in", () => {
  for (const names of [undefined, { agt_1: "Scout" }]) {
    const blocks = askBlocks({ act: "act_1", what: "Add a note", agentName: "Mia", capName: "crm.note", input: { a: "constructor", b: "toString", c: "__proto__", d: "agt_1" }, ...(names ? { names } : {}) });
    const rows = (blocks.find((b) => b.type === "table")!.data as { rows: [string, string][] }).rows;
    assert.deepEqual(rows, [["a", "constructor"], ["b", "toString"], ["c", "__proto__"], ["d", names ? "Scout" : "agt_1"]]);
  }
});
