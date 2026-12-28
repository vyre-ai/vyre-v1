// A card is filled in after the chat was scrolled: who was at the end stays at the end, so Allow is not left behind the writing box.
import test from "node:test";
import assert from "node:assert/strict";
import { createCards } from "./card.ts";

const draw = (from: number): number => {
  const chat = { scrollTop: from, scrollHeight: 1000, clientHeight: 600 };
  const slot = { dataset: { askcard: "gone" }, replaceChildren: () => { chat.scrollHeight = 1200; } };
  const root = { ownerDocument: { defaultView: null }, querySelector: (s: string) => (s === ".at.thr" ? chat : null), querySelectorAll: (s: string) => (s === ".askwords" ? [] : [slot]), addEventListener: () => undefined, removeEventListener: () => undefined };
  const cards = createCards(root as unknown as HTMLElement, () => ({}) as never);
  cards.draw("th", [], "me", {});
  cards.stop();
  return chat.scrollTop;
};

test("the end of the chat stays in view when a card adds height there", () => {
  assert.equal(draw(400), 1200);
});

test("someone reading further up is not moved", () => {
  assert.equal(draw(100), 100);
});
