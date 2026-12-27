// "/" in a message box offers the skills of whoever answers there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { slashMatches } from "./at-list.ts";
import { skillActions, skillList } from "./skill-list.ts";

const answer = {
  skills: [
    { name: "letters", description: "Short letters.\n  In our voice.", system: false, enabled: true },
    { name: "clean-code", description: "Tidy code", system: false, enabled: true },
    { name: "working-in-vyre", description: "The manual", system: true, enabled: true },
    { name: "old", description: "", system: false, enabled: false },
    { name: "taken", description: "", system: false, enabled: true, shadowedBy: "agent" },
    { name: "bad", description: "", system: false, enabled: true, broken: "cannot be read" },
  ],
};

test("a person picks from the skills that are used: none of Vyre's own, none switched off, beaten or broken", () => {
  assert.deepEqual(skillActions(answer).map((s) => [s.name, s.hint, s.insert]), [
    ["/letters", "Short letters. In our voice.", "/letters "],
    ["/clean-code", "Tidy code", "/clean-code "],
  ]);
  assert.deepEqual(skillActions(null), []);
});

test("/ finds a skill by its start or by any part of its name, and every one fits after a bare /", () => {
  const rows = skillActions(answer);
  for (const typed of ["/clean", "/code", "/clean-c"]) assert.deepEqual(slashMatches(rows, typed).map((s) => s.name), ["/clean-code"], typed);
  const many = skillActions({ skills: Array.from({ length: 40 }, (_, i) => ({ name: `s${i}` })) });
  assert.equal(slashMatches(many, "/").length, 40);
});

const settled = (): Promise<void> => new Promise((done) => setImmediate(done));

test("the list comes from the agent that answers in this box, and another box never shows it", async () => {
  let box = "a";
  let told = 0;
  const asked: string[] = [];
  const list = skillList({ key: () => box, agent: async () => (box === "nobody" ? "" : `agent-${box}`), read: async (id) => (asked.push(id), skillActions({ skills: [{ name: `of-${id}` }] })) });
  assert.deepEqual(list(() => told++), []);
  await settled();
  assert.equal(told, 1);
  assert.deepEqual(list().map((s) => s.name), ["/of-agent-a"]);
  box = "b";
  assert.deepEqual(list(), []);
  await settled();
  assert.deepEqual(list().map((s) => s.name), ["/of-agent-b"]);
  box = "nobody";
  list();
  await settled();
  assert.deepEqual(list(), []);
  assert.ok(!asked.includes(""));
});

test("a read that fails leaves a plain box and is tried again", async () => {
  let fails = true;
  const list = skillList({ key: () => "", agent: async () => "a", read: async () => (fails ? Promise.reject(new Error("no")) : skillActions(answer)) });
  list();
  await settled();
  fails = false;
  assert.deepEqual(list(), []);
  await settled();
  assert.equal(list().length, 2);
});
