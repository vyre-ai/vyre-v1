// The grey line under an approval card's question never says the question again.
import test from "node:test";
import assert from "node:assert/strict";
import { holdView } from "./hold.ts";

const words = { agent: "Mira", nameOf: () => undefined, yours: () => "" };
const card = (summary: string) =>
  holdView({ title: summary, summary, blocks: [{ type: "approval", data: { cap: "threads.members.add", act: "access", input: {}, wants: "add Ben to #kitchen" } }] }, words);

test("a summary that is the question is not shown twice", () => {
  assert.equal(card("Mira wants to add Ben to #kitchen").question, "Mira wants to add Ben to #kitchen");
  assert.equal(card("Mira wants to add Ben to #kitchen").what, "");
  assert.equal(card("Mira wants to add Ben to #kitchen.").what, "");
});

test("the same sentence with the longer name of the agent is not shown twice", () => {
  const short = { ...words, agent: "Assistant" };
  const summary = "Anna’s Assistant wants to add Ben to #kitchen";
  const hv = holdView({ title: summary, summary, blocks: [{ type: "approval", data: { cap: "threads.members.add", act: "access", input: {}, wants: "add Ben to #kitchen" } }] }, short);
  assert.equal(hv.question, "Assistant wants to add Ben to #kitchen");
  assert.equal(hv.what, "");
  assert.equal(card("Sent before: no. Mira wants to add Ben to #kitchen").what, "Sent before: no. Mira wants to add Ben to #kitchen");
});

test("a summary that says more is kept", () => {
  assert.equal(card("Mira wants to add Ben to #kitchen at 9:00").what, "Mira wants to add Ben to #kitchen at 9:00");
});
