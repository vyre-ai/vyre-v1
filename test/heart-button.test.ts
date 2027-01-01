// What counts as a heart: what the button in a chat sends, and the red sign from any other device.
import test from "node:test";
import assert from "node:assert/strict";
import { messageMaps } from "../ui/src/v2/room/msg-maps.ts";
import { heartIn } from "../lib/heart.ts";

const event = (emoji: unknown, removed = false) => ({ actor: "usr_dana", payload: { messageId: "msg_1", threadId: "thr_a", emoji, removed } });

test("what the heart button sends is a heart, given and taken back", () => {
  const map = messageMaps.act!["room.message.heart"] as { input: (i: unknown) => { emoji: string; remove?: boolean } };
  for (const remove of [false, true]) {
    const sent = map.input({ thread: "thr_a", message: "msg_1", remove });
    assert.equal(heartIn(event(sent.emoji, sent.remove === true))?.removed, remove, `the button sends ${sent.emoji}`);
  }
});

test("the red sign is a heart too, with and without its colour mark; another reaction is not", () => {
  for (const e of ["\u2764\uFE0F", "\u2764"]) assert.ok(heartIn(event(e)), JSON.stringify(e));
  for (const e of ["\u{1F44D}", "+1", "thumbs_up", "\u{1F494}", "", undefined]) assert.equal(heartIn(event(e)), null, String(e));
});
