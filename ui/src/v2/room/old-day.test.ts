// A chat brought in from another tool is posted today, but its old words were not said today.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { oldChatText } from "../../../../lib/old-chat.ts";
import { layout } from "./model.ts";
import { oldWords } from "./old-words.ts";

const said = [{ role: "user", text: "Old question" }, { role: "assistant", text: "Old answer" }];
const oldMessage = (next?: string) => ({ k: "old" as const, id: "m1", day: "Today", at: "09:00", by: "prn_me", text: "", old: oldWords(oldChatText("isc_1", said, next))! });
const reply = { k: "m" as const, id: "m2", day: "Today", at: "09:01", by: "agt_a", text: "New answer" };
const order = (next?: string) => layout({ messages: [oldMessage(next), reply] }).map((e) => (e.kind === "item" ? e.msg.id : e.kind));

test("no day stands over the old words", () => {
  assert.deepEqual(order(), ["m1", "day", "m2"]);
});

test("with a first request, the day is said once, under the old words and not again before the answer", () => {
  assert.deepEqual(order("Do it"), ["m1", "m2"]);
});
