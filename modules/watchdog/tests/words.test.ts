// A sentence becomes a check only when every word of it was understood.
import test from "node:test";
import assert from "node:assert/strict";
import { checkOf, checkWords } from "../words.ts";
import type { Scope } from "../words.ts";

const reads = (text: string, scope: Scope = "project"): string | null => {
  const c = checkOf(text, scope);
  return c && checkWords(c, scope);
};

test("rules people write are understood, and said back in plain words", () => {
  for (const [text, scope, words] of [
    ["tell me if spending passes $300 in a day", "project", "Spending in this project is more than $300 in one day"],
    ["Watchdog, please tell me when the spending in this project goes over $1,250.50 per week.", "project", "Spending in this project is more than $1,250.50 in one week"],
    ["Let me know if spend reaches $20 a month", "thread", "Spending in this chat is at least $20 in one month"],
    ["warn me if spending in this chat exceeds $5 in a day", "thread", "Spending in this chat is more than $5 in one day"],
    ["Never spend more than $40 a day", "space", "Spending in this space is more than $40 in one day"],
    ["Don\u2019t spend over $40 per day", "space", "Spending in this space is more than $40 in one day"],
    ["tell me if more than 5 tasks are late", "project", "More than 5 tasks in this project are late"],
    ["tell me if there are at least 10 open tasks", "project", "At least 10 tasks in this project are open"],
    ["Tell me when a task is overdue", "project", "A task in this project is late"],
  ] as const)
    assert.equal(reads(text, scope), words, text);
});

test("a sentence with a part that would not be checked is not a rule", () => {
  for (const text of [
    "tell me if spending passes $300 in a day unless it is Friday",
    "tell me if spending on Rook passes $300 in a day",
    "tell me if spending passes $300", // in what time?
    "tell me if spending passes €300 in a day",
    "tell me if spending passes $3,00 in a day",
    "tell me if spending passes $0 in a day",
    "tell me if spending in this chat passes $300 in a day", // said in a project: another place
    "do not tell me if spending passes $300 in a day",
    "tell Alina if spending passes $300 in a day",
    "stop the agent if spending passes $300 in a day",
    "tell me if at least 0 tasks are late",
    "tell me if a client is angry",
    "spending",
  ])
    assert.equal(reads(text), null, text);
});

test("tasks are counted for a project only", () => {
  assert.equal(reads("tell me if more than 5 tasks are late", "space"), null);
  assert.equal(reads("tell me if more than 5 tasks are late", "thread"), null);
});
