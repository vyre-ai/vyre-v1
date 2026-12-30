// The words for where an alarm answers. Which chat that is, and who reads it, the server says (test/routine.alarm-chat.live.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { answerLine, postedTo } from "./answers-in.ts";

test("a named chat is named, and others are mentioned only when they read it", () => {
  assert.equal(answerLine({ newChat: false, name: "Kitchen plans", shared: false }), "Posted to “Kitchen plans”.");
  assert.equal(answerLine({ newChat: false, name: "#general", shared: true }), "Posted to “#general”. Others in that chat read it.");
});

test("an answer that goes to a new chat says so", () => {
  assert.equal(postedTo({ newChat: true }), "Posted to a new chat");
  assert.equal(answerLine({ newChat: true }), "Posted to a new chat.");
});
