// "@" in a message box offers people and agents, best guess first, and writes the picked name in.
import assert from "node:assert/strict";
import test from "node:test";
import { atDone, atInsert, atMatches, atQuery, callable } from "./at-list.ts";

const all = [
  { id: "a1", name: "Mira", kind: "agent" as const },
  { id: "u1", name: "Maya Chen", kind: "person" as const },
  { id: "a2", name: "Designer", kind: "agent" as const },
];

test("the list opens after @ at the start of a word, and not inside an address", () => {
  assert.deepEqual(atQuery("ask @ma", 7), { start: 4, q: "ma" });
  assert.deepEqual(atQuery("@", 1), { start: 0, q: "" });
  assert.equal(atQuery("write to jo@acme", 16), null);
  assert.equal(atQuery("no sign here", 12), null);
});

test("names are found by any word of them, names that start with it first", () => {
  assert.deepEqual(atMatches(all, "m").map((n) => n.name), ["Mira", "Maya Chen"]);
  assert.deepEqual(atMatches(all, "che").map((n) => n.name), ["Maya Chen"]);
  assert.deepEqual(atMatches(all, "maya ch").map((n) => n.name), ["Maya Chen"]);
  assert.deepEqual(atMatches(all, "zed"), []);
  assert.equal(atMatches(Array.from({ length: 30 }, (_, i) => ({ id: String(i), name: `P${i}`, kind: "person" as const })), "").length, 7);
});

test("picking writes the name where the @ was and leaves the cursor after it", () => {
  assert.deepEqual(atInsert("ask @ma to look", { start: 4, q: "ma" }, "Maya Chen"), { text: "ask @Maya Chen to look", caret: 15 });
});

test("only people and agents who can be called are offered", () => {
  const list = callable([
    { id: "me", name: "Ada", kind: "person" },
    { id: "u2", name: "Ben", kind: "person" },
    { id: "a3", name: "Ben's Assistant", kind: "agent", private: true },
    { id: "a4", name: "Old", kind: "agent", hidden: true },
    { id: "a1", name: "Mira", kind: "agent" },
    { id: "s1", name: "Backups", kind: "service" },
  ], "me");
  assert.deepEqual(list.map((n) => n.id), ["u2", "a1"]);
});

test("a whole name followed by a space is done, so Enter sends and does not take a longer name", () => {
  const two = [{ id: "a1", name: "Juno", kind: "agent" as const }, { id: "a2", name: "Juno Vale", kind: "agent" as const }];
  assert.equal(atDone(two, "Juno "), true);
  assert.equal(atDone(two, "Juno"), false);
  assert.equal(atDone(two, "Juno V"), false);
  assert.equal(atDone(two, "Juno Vale "), true);
});
