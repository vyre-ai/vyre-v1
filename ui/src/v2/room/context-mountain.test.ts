// The context page as a tree: the sentence on top, and figures that add up.
import test from "node:test";
import assert from "node:assert/strict";
import { contextCard, contextMapFrom, tokens } from "./context-mountain.ts";
import { contextWork } from "./sample-context.ts";
import { findAll, hasCls, textOf, type VNode } from "./vnode.ts";

const mapOf = (id: string) => contextWork(id)!.numbers!.agents![0]!.contextMap!;
const k = (s: string): number => (s.endsWith("M") ? Number(s.slice(0, -1)) * 1000 : s.endsWith("k") ? Number(s.slice(0, -1)) : 0);
const first = (n: VNode, cls: string): string => textOf(findAll(n, (v) => hasCls(v, cls))[0]!);

test("a long chat says how long it is and what is worked from, a short one only the second", () => {
  assert.match(first(contextCard("Mira", mapOf("th_ctxlong")), "cx-works"), /^This chat is \d\.\dM tokens long\. Mira works from 73k\.$/);
  assert.equal(first(contextCard("Mira", mapOf("th_ctx")), "cx-works"), "Mira works from 53k.");
  assert.equal(tokens(1_000_000), "1M");
});

test("what is inside an opened part adds up to its row", () => {
  for (const chat of ["th_ctx", "th_ctxlong"]) {
    const map = mapOf(chat);
    for (const p of map.parts.filter((x) => x.items?.some((i) => i.tokens !== undefined))) {
      const card = contextCard("Mira", map, { open: [p.id] });
      const row = first(findAll(card, (v) => v.data?.["id"] === p.id && hasCls(v, "cx-row"))[0]!, "cx-val");
      const inside = findAll(findAll(card, (v) => hasCls(v, "cx-in"))[0]!, (v) => hasCls(v, "cx-val")).map((v) => k(textOf(v)));
      assert.equal(inside.reduce((a, b) => a + b, 0), k(row), `${chat} ${p.id}`);
    }
  }
});

test("items that say more than their part has are listed without sizes, and a shortfall is named", () => {
  const made = (items: number[]) => contextCard("Mira", { messages: [1, 2], parts: [{ id: "a", name: "A", series: [9000, 9000], items: items.map((tokens, i) => ({ name: "n" + i, tokens })) }] }, { open: ["a"] });
  const lines = (c: VNode): string => textOf(findAll(c, (v) => hasCls(v, "cx-in"))[0]!);
  assert.equal(lines(made([7000, 6000])), "n0n1");
  assert.equal(lines(made([4000, 2000])), "n04kn12kEverything else3k");
});

test("after one reply the card has the sentence and the parts, with no shape to draw yet", () => {
  const map = contextMapFrom({ messages: [1], parts: [{ id: "own", name: "Own", series: [29_880] }, { id: "talk", name: "Messages", series: [120], items: [{ name: "Yours", tokens: 120 }] }] })!;
  const card = contextCard("Mira", map, { open: ["talk"] });
  assert.equal(first(card, "cx-works"), "Mira works from 30k.");
  assert.equal(findAll(card, (v) => hasCls(v, "cx-chart")).length, 0);
  assert.deepEqual(findAll(card, (v) => hasCls(v, "cx-val")).map(textOf), ["under 1k", "under 1k", "30k"]);
});

test("a part nothing is in reads 0, a small one never does", () => {
  const map = contextMapFrom({ messages: [1, 2], parts: [{ id: "own", name: "Own", series: [9000, 9000] }, { id: "talk", name: "Messages", series: [100, 300] }, { id: "results", name: "Files", series: [500, 0] }] })!;
  assert.deepEqual(findAll(contextCard("Mira", map), (v) => hasCls(v, "cx-val")).map(textOf), ["0", "under 1k", "9k"]);
});
