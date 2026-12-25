// What the phone chat offers under a failed step, and when it puts the cursor in the message box.
import assert from "node:assert/strict";
import test from "node:test";
import { msgOf } from "./live.ts";
import { viewThread, type People } from "./threads.ts";
import { greets } from "./typing.ts";
import type { Thread } from "./types.ts";

const fail = {
  k: "fail",
  id: "m1",
  day: "",
  at: "",
  ts: "",
  text: "The license has ended.",
  fix: "usr_o",
} as unknown as Parameters<typeof msgOf>[0];
const thread = (messages: Thread["messages"]): Thread => ({
  project: { id: "p", n: "p" },
  thread: { id: "t", n: "Chat", who: [], line: "", at: "", st: "active", q: "", asks: [], live: null, only: null },
  messages,
});
const me = (id: string): People => ({ me: id, names: {} });

test("the person who can enter the code gets the button; nobody else does", () => {
  const t = thread([msgOf(fail)]);
  assert.match(viewThread(t, {}, "", me("usr_o")), /<button[^>]*data-a="settings"[^>]*>Enter the code</);
  assert.doesNotMatch(viewThread(t, {}, "", me("usr_b")), /Enter the code/);
});

test("an empty chat is greeted with the cursor once", () => {
  const once = greets();
  assert.equal(once(thread([])), true);
  assert.equal(once(thread([])), false);
  assert.equal(greets()(thread([{ k: "m", by: "usr_o", at: "", t: "hi" }])), false);
  assert.equal(greets()(null), false);
});
