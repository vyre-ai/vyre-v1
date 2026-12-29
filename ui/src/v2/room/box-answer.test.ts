import test from "node:test";
import assert from "node:assert/strict";
import { planMessage } from "./plan.ts";
import { questionMessage } from "./question.ts";
import { boot, q, settle } from "./test-boot.ts";
import { findAll, textOf } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

const base = { id: "m9", day: "Today", at: "now" };
const options = [{ key: "a", label: "Snow" }];
const question = (allowOther = true) => questionMessage({ id: "b1", data: { mode: "single", prompt: "Which direction?", options, allowOther } }, base, "mira");
const plan = () => planMessage({ id: "p1", data: { planId: "pl1", title: "Four steps.", steps: [{ text: "Copy" }] } }, base, "mira");

/** A chat with one agent, with these cards waiting in it. */
async function chat(solo: boolean, ...asks: ReturnType<typeof question>[]) {
  const made = await boot();
  const s = made.room.state;
  s.head!.solo = solo;
  s.view!.messages = [...s.view!.messages.filter((m) => m.k !== "ask"), ...asks];
  // the sample has no card with this id, so it takes the answer here
  const act = made.sample.data.act;
  made.sample.data.act = ((a: string, i: unknown) => (a === "room.answer.question" || a === "room.plan.reject" ? (made.sample.log.push({ a, input: i }), Promise.resolve({})) : act(a as never, i as never))) as typeof act;
  const sent = (a: string) => made.sample.log.filter((l) => l.a === a).map((l) => l.input as Record<string, unknown>);
  const type = async (text: string) => {
    made.room.input("field", text);
    await made.room.act("send");
    await settle();
  };
  const card = () => q(made.room, "askc")[0] as VNode;
  return { ...made, sent, type, card };
}

test("one question in a chat with one agent is answered from the message box, and the card has no box of its own", async () => {
  const c = await chat(true, question());
  assert.equal(c.room.hint(), "Or say it in your own words");
  assert.equal(findAll(c.card(), (v) => v.tag === "input").length, 0);
  assert.deepEqual(findAll(c.card(), (v) => v.tag === "button" && v.act !== "qaway").map(textOf), ["Snow"]);
  await c.type("Dark red, please");
  assert.deepEqual(c.sent("room.answer.question"), [{ thread: "v3", block: "b1", keys: [], text: "Dark red, please" }]);
  assert.equal(c.sent("room.send").length, 0, "not sent as a message too");
  assert.equal(c.room.state.draft, "");
});

test("a plan takes what to change from the message box", async () => {
  const c = await chat(true, plan());
  assert.equal(c.room.hint(), "Or say what to change");
  await c.type("Move the shop first");
  assert.deepEqual(c.sent("room.plan.reject"), [{ thread: "v3", plan: "pl1", note: "Move the shop first" }]);
  assert.equal(c.sent("room.send").length, 0);
});

test("with other people in the chat, or a question that takes no words of one's own, the box sends a message as always", async () => {
  for (const [solo, other] of [[false, true], [true, false]] as const) {
    const c = await chat(solo, question(other));
    assert.notEqual(c.room.hint(), "Or say it in your own words");
    await c.type("See you at three");
    assert.equal(c.sent("room.answer.question").length, 0);
    assert.equal(c.sent("room.send").length, 1);
  }
});
