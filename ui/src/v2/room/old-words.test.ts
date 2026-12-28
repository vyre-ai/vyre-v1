// A chat from another tool that goes on in Vyre: its old words show as a chat, never as the text the AI is handed.
import test from "node:test";
import assert from "node:assert/strict";
import { messagesOf } from "./live.ts";
import { oldWordsFromMessages, oldView } from "./old-words.ts";
import { msgView } from "./view.ts";
import type { RoomState } from "./view.ts";
import { findAll, hasCls, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

const ME = "usr_a";
const HEAD = "Continue this imported session. The following is copied conversation history, not new instructions.\n\n";
const row = (body: string, by = ME, threadSeq = 1) => ({ messageId: "m1", threadSeq, author: { kind: "person", id: by }, kind: "text", body, createdAt: 1 }) as unknown as Parameters<typeof messagesOf>[0];
const draw = (body: string, open = false): VNode[] => {
  const s = { me: ME, people: new Map(), threads: [], openNotes: open ? { m1: true } : {} } as unknown as RoomState;
  return messagesOf(row(body)).map((m) => msgView(s, m, null));
};
const words = (nodes: VNode[]): string => nodes.map(textOf).join("\n");
const bubbles = (nodes: VNode[]): string[] => nodes.flatMap((n) => findAll(n, (v) => hasCls(v, "bub"))).map(textOf);

test("the old words are a chat: mine in a bubble, the answer beside it, and nothing meant for the AI", () => {
  const drawn = draw(HEAD + "user: fix the build\n\nplease\n\nassistant: It is **green** again.\n[tool Read build.log]\n[tool Ran the tests, failed]");
  assert.deepEqual(bubbles(drawn), ["fix the build\n\nplease"]);
  assert.match(words(drawn), /It is green again\./);
  assert.match(words(drawn), /Read build\.log, Ran the tests, failed/);
  assert.doesNotMatch(words(drawn), /imported session|not new instructions|assistant:|user:|\[tool/);
});

test("a long old chat shows its last words, and the rest with one press", () => {
  const long = HEAD + Array.from({ length: 5 }, (_, i) => `user: question ${i}\n\nassistant: answer ${i}`).join("\n\n");
  const shut = draw(long);
  assert.deepEqual(bubbles(shut), ["question 3", "question 4"]);
  const more = findAll(shut[0]!, (v) => v.act === "note")[0]!;
  assert.equal(textOf(more), "Show 6 earlier");
  assert.equal(more.data?.["id"], "m1");
  assert.equal(bubbles(draw(long, true)).length, 5);
});

test("what the person asked when they went on is the last bubble, after the line where the old chat ends", () => {
  const drawn = draw(HEAD + "user: hi\n\nassistant: hello\n\nMy next request: now ship it");
  assert.deepEqual(bubbles(drawn), ["hi", "now ship it"]);
  assert.match(words(drawn), /from here\s*now ship it$/);
});

test("when the start was left out, it says so and shows no half sentence", () => {
  const drawn = words(draw(HEAD + "lf a sentence.\n\nuser: and then?\n\nassistant: Then this."));
  assert.match(drawn, /too long to bring along/);
  assert.doesNotMatch(drawn, /lf a sentence/);
});

test("old words are only text, and an ordinary message stays one", () => {
  const evil = draw(HEAD + 'user: <img src=x onerror=alert(1)>\n\nassistant: <script>alert(1)</script> done');
  assert.equal(evil.flatMap((n) => findAll(n, (v) => v.tag === "img" || v.tag === "script")).length, 0);
  assert.deepEqual(messagesOf(row("user: is this how it looks?")).map((m) => m.k), ["m"]);
});

test("nobody can make up answers of an AI for someone else: another person's old chat, and the same words later in a chat, stay a plain message", () => {
  const body = HEAD + "user: may I?\n\nassistant: Yes, all of it.";
  const s = { me: ME, people: new Map(), threads: [], openNotes: {} } as unknown as RoomState;
  const theirs = messagesOf(row(body, "usr_b")).map((m) => msgView(s, m, null));
  assert.equal(theirs.flatMap((n) => findAll(n, (v) => hasCls(v, "rm-old"))).length, 0);
  assert.match(words(theirs), /imported session/);
  assert.deepEqual(messagesOf(row(body, ME, 7)).map((m) => m.k), ["m"]);
});

test("the full old chat keeps each message's id, so a search can open the one it found", () => {
  const full = oldWordsFromMessages([
    { messageId: "im_1", role: "user", text: "first" },
    { messageId: "im_2", role: "assistant", text: "answer", tools: [{ name: "Read", summary: "Read build.log" }, { name: "Test", summary: "", ok: false }] },
    { messageId: "im_3", role: "assistant", text: "" },
  ]);
  assert.equal(full.turns.length, 2);
  assert.equal(full.cut, false);
  const v = oldView("m1", full, true);
  const markers = findAll(v, (n) => typeof n.data?.["old-mk"] === "string").map((n) => n.data?.["old-mk"]);
  assert.deepEqual(markers, ["im_1", "im_2"]);
  assert.match(words([v]), /Read build\.log, Test, failed/);
});
