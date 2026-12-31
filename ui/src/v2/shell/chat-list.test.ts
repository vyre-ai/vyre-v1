import test from "node:test";
import assert from "node:assert/strict";
import { chatLines, chatRows, namedChats } from "./chat-list.ts";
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
  assert.deepEqual(all.map((c) => c.title), ["Mira", "Price list", "Sam Ortiz", "Launch"]);
  assert.deepEqual(namedChats(chatRows(recent), {}, "", true).map((c) => c.id), ["c5"], "the archived one is kept apart");
  assert.deepEqual(chatRows(recent).map((r) => !!r.archived), [true, false, false, false, false]);
  assert.deepEqual(namedChats(chatRows(recent), { per_s: "Sam Ortiz" }, " ORT ").map((c) => c.id), ["c4"]);
});

test("a project's main chat says which project it opens, a thread or an ordinary chat does not", () => {
  const rows = chatRows({ today: [row("c1", "marketing", 3, { kind: "channel", projectId: "prj_1" }), row("c2", "Newsletter", 2, { kind: "chat", projectId: "prj_1" }), row("c3", "general", 1, { kind: "channel" })] });
  assert.deepEqual(namedChats(rows, {}, "").map((c) => c.mainOf), ["prj_1", undefined, undefined]);
});

test("the talk before this one stands under its chat, opens where it began, and is found by its own name", () => {
  const rows = chatRows({ today: [row("c1", "Autumn dinner", 9, { before: { title: "Repairing the printer", messageId: "msg_1", at: 4 } }), row("c2", "Launch", 8)] });
  const lines = (q: string) => chatLines(rows, {}, q).map((c) => [c.id, c.title, c.from]);
  const before = ["c1", "Before: Repairing the printer", "msg_1"];
  assert.deepEqual(lines(""), [["c1", "Autumn dinner", undefined], before, ["c2", "Launch", undefined]]);
  assert.deepEqual(lines(" PRINT "), [before]);
  assert.deepEqual(lines("dinner"), [["c1", "Autumn dinner", undefined]]);
  assert.deepEqual(namedChats(rows, {}, "").map((c) => c.title), ["Autumn dinner", "Launch"], "Home's few rows stay chats only");
});

test("a chat with one agent keeps saying who it is with, under whatever title", () => {
  knowFaces([{ agentId: "agt_r", name: "Rio" }]);
  const rows = chatRows({ today: [row("c1", "Day Question Answer", 4, { agents: ["agt_r"] }), row("c2", "New chat", 3, { agents: ["agt_r"] }), row("c3", "Plan", 2, { agents: ["agt_r", "agt_m"] }), row("c4", "Launch", 1, { agents: ["agt_r"], projectId: "prj_1" })] });
  assert.deepEqual(namedChats(rows, {}, "").map((c) => c.with), [{ id: "agt_r", name: "Rio" }, { id: "agt_r", name: "Rio" }, undefined, undefined]);
  assert.deepEqual(chatLines(rows, {}, "day").map((c) => c.with?.name), ["Rio"]);
});
