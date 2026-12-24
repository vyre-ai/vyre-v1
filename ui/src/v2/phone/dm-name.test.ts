// A chat that is just you and a colleague is named after the colleague: in its heading and in the list, on a computer and a phone. It once read "New chat" or "Chat", so three of them looked the same.
import test from "node:test";
import assert from "node:assert/strict";
import { createTidy } from "../room/tidy.ts";
import { threadOf } from "../room/live.ts";
import { viewThread, viewThreads } from "./threads.ts";

const row = threadOf({ threadId: "thr_1", agents: [], members: [{ id: "usr_anna", kind: "person" }, { id: "usr_ben", kind: "person" }], createdAt: 1 } as never);
const names = { me: "usr_anna", names: { usr_anna: "Anna", usr_ben: "Ben" } };

test("the computer names it after the colleague", () => {
  const state = { me: "usr_anna", threads: [], people: new Map([["usr_anna", { name: "Anna" }], ["usr_ben", { name: "Ben" }]]) };
  const tidy = createTidy(state, () => 2);
  assert.equal(tidy.threads([row])[0]!.name, "Ben");
});

test("the phone names it after the colleague, in the list and in the heading", () => {
  const thread = { id: "thr_1", n: "", who: [], people: row.people!, line: "", at: "", st: "active" as const, q: "", asks: [], live: null, only: null };
  const list = viewThreads({ project: { id: "c", n: "Chat" }, threads: [thread] }, false, () => "", names);
  assert.match(list, />Ben</);
  const open = viewThread({ project: { id: "c", n: "" }, thread, messages: [] }, {}, "", names);
  assert.match(open, />Ben</);
});
