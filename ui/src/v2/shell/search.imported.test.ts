// Imported chats found by search: the sentence is shown, and Return opens the chat at that message.
import assert from "node:assert/strict";
import test from "node:test";
import { oldChats } from "./chat-list.ts";
import { hitsOf } from "./live.ts";

test("an imported chat hit shows the sentence it was said in and opens at that old message", () => {
  const out = hitsOf({ hits: [{ kind: "chat", id: "isc_new", title: "Garden quote", link: "vyre://imported/isc_new", snippet: "the harbor lease is due Friday", messageId: "ims_2", updatedAt: 900, score: 1 }] }, { q: "lease" });
  assert.equal(out.length, 1);
  assert.equal(out[0]?.moved, true);
  assert.equal(out[0]?.sub, "Imported \u00b7 the harbor lease is due Friday");
  assert.deepEqual(out[0]?.open, { kind: "imported", id: "isc_new", at: "old:ims_2", find: "lease" });
});

test("a normal chat hit shows the sentence and opens at its message", () => {
  const out = hitsOf({ hits: [{ kind: "chat", id: "thr_1", title: "Plan", link: "vyre://thread/thr_1", snippet: "bring the clinic logo", messageId: "msg_7", score: 1 }] }, { q: "clinic logo" });
  assert.equal(out[0]?.sub, "Chat \u00b7 bring the clinic logo");
  assert.deepEqual(out[0]?.open, { kind: "chat", id: "thr_1", at: "msg_7", find: "clinic logo" });
});

test("moved chats carry the matched sentence and message while listing", async () => {
  const rows = await oldChats({ sessions: [{ conversationId: "isc_1", title: "Garden quote", startedAt: 500, snippet: "the harbor lease is due Friday", messageId: "ims_4", messageAt: 500 }] });
  assert.deepEqual(rows, [{ id: "isc_1", title: "Garden quote", at: 500, snippet: "the harbor lease is due Friday", messageId: "ims_4", messageAt: 500 }]);
});
