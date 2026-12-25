import test from "node:test";
import assert from "node:assert/strict";
import { chatRows, namedChats } from "./chat-list.ts";
import { knowFaces } from "../faces/shapes.ts";

const row = (threadId: string, title: string, lastAt: number, more: Record<string, unknown> = {}) => ({ threadId, title, lastAt, agents: [], unread: 0, ...more });
const recent = {
  starred: [row("c2", "Price list", 20)], today: [row("c3", "New chat", 30, { agents: ["agt_m"] })], yesterday: [row("c4", "New chat", 10, { people: ["per_s"] })],
  earlier: [row("c1", "Launch", 5)], archived: [row("c5", "New chat", 40)], nextUnread: null,
};

test("every chat once, newest first, whichever group the server put it in", () => {
  assert.deepEqual(chatRows(recent).map((r) => r.id), ["c5", "c3", "c2", "c4", "c1"]);
});

test("a chat nobody named is called by who is in it, and typing finds it by any part of the name", () => {
  knowFaces([{ agentId: "agt_m", name: "Mira" }]);
  const all = namedChats(chatRows(recent), { per_s: "Sam Ortiz" }, "");
  assert.deepEqual(all.map((c) => c.title), ["New chat", "Mira", "Price list", "Sam Ortiz", "Launch"]);
  assert.deepEqual(namedChats(chatRows(recent), { per_s: "Sam Ortiz" }, " ORT ").map((c) => c.id), ["c4"]);
});
