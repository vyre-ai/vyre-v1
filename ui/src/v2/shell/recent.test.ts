import assert from "node:assert/strict";
import test from "node:test";
import { chatRows } from "./chat-list.ts";
import { recentHtml } from "./recent.ts";

const NOW = 1_798_757_751_000;
const main = { threadId: "thr_main", kind: "channel", title: "Book 10 demo calls", projectId: "prj_1", lastAt: NOW, agents: [], people: [] };
const goal = { threadId: "thr_goal", kind: "chat", title: "Book 10 demo calls", goalId: "gol_1", lastAt: NOW + 1, agents: [], people: [] };
const shown = (answer: unknown): string[] => [...recentHtml({ chats: chatRows(answer), people: {} }, "", NOW).matchAll(/data-act="recent-open" data-id="([^"]+)"/g)].map((m) => m[1]!);

test("a project and its goal under one name are one row on Home: the project's chat", () => {
  assert.deepEqual(shown({ today: [goal, main] }), ["thr_main"]);
});

test("a goal's own chat stays when nothing else has its name", () => {
  assert.deepEqual(shown({ today: [goal] }), ["thr_goal"]);
  assert.deepEqual(shown({ today: [{ ...goal, title: "Ten calls in May" }, main] }), ["thr_goal", "thr_main"]);
});

test("a goal's own chat stays when the project's chat was put away", () => {
  assert.deepEqual(shown({ today: [goal], archived: [main] }), ["thr_goal"]);
});

test("two chats a person named alike both stay", () => {
  assert.deepEqual(shown({ today: [{ ...goal, goalId: undefined }, main] }), ["thr_goal", "thr_main"]);
});
