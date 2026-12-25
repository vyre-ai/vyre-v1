// The sentence and the lines under the agents when there is little to say, or a part could not be read.
import test from "node:test";
import assert from "node:assert/strict";
import { listHtml } from "./list.ts";
import type { Everyone } from "./model.ts";
import type { Member } from "./queries.ts";

const agent = (id: string, status: string, o: Partial<Member> = {}): Member => ({
  id,
  name: id,
  role: "Keeps the books",
  face: id,
  ownerId: "u",
  status,
  outside: false,
  assistant: false,
  ...o,
});
const all = (o: Partial<Everyone>): Everyone => ({
  members: [],
  people: [],
  me: "u",
  admin: false,
  asks: [],
  busy: [],
  autos: { on: 0, more: false },
  ...o,
});
const words = (e: Everyone): string =>
  listHtml(e, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

test("nobody working and nothing waiting says so", () => {
  assert.match(words(all({ members: [agent("a", "asleep")] })), /Everyone is resting\. Nobody needs you\./);
  assert.match(words(all({})), /No agents yet\./);
});

test("two that need you are counted, and nobody working is said", () => {
  const asks = [
    { thread: "", text: "x", by: "a", kind: "answer" },
    { thread: "", text: "y", by: "b" },
  ];
  const out = words(all({ members: [agent("a", "asleep"), agent("b", "asleep")], asks }));
  assert.match(out, /Two need you\. Nobody is working\./);
  assert.match(out, /a Needs your answer/);
  assert.match(out, /b Needs you/);
});

test("what waits could not be read: the page does not claim that nobody needs you", () => {
  assert.doesNotMatch(words(all({ members: [agent("a", "working")], asks: null })), /needs you/);
});

test("something waits that no agent asked: the page does not say nobody needs you", () => {
  const asks = [
    { thread: "t", text: "x", kind: "answer" },
    { thread: "", text: "y", by: "agt_gone" },
  ];
  for (const one of asks)
    assert.doesNotMatch(words(all({ members: [agent("a", "asleep")], asks: [one] })), /Nobody needs you/);
});

test("the automations link counts only what was read, and only an admin may invite", () => {
  assert.match(words(all({ autos: null })), /See automations/);
  assert.match(words(all({ autos: { on: 1, more: false } })), /1 automation runs on its own/);
  assert.doesNotMatch(words(all({})), /Invite/);
  assert.match(words(all({ admin: true })), /Invite/);
});

test("names and jobs are only text", () => {
  const html = listHtml(all({ members: [agent("a", "asleep", { name: "<img src=x>", role: "<b>x</b>" })] }), "");
  assert.doesNotMatch(html, /<img src=x>|<b>x<\/b>/);
});
