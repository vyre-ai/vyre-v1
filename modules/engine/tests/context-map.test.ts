// A fold is where the summary grew and the talk under it fell away: each is counted, with what it took out.
import test from "node:test";
import assert from "node:assert/strict";
import { contextMapOf } from "../context-map.ts";

const point = (seq: number, talk: number, summary: number, total: number) => ({ total, parts: { seq, sizes: { talk: { "": talk }, summary: { "": summary } } } });

test("two tidy-ups are counted, with what each folded", () => {
  const map = contextMapOf([point(1, 20000, 0, 30000), point(2, 1000, 2000, 13000), point(3, 30000, 2000, 42000), point(4, 1000, 3000, 14000)])!;
  assert.equal(map.tidied, 2);
  assert.deepEqual(map.folds?.map((f) => f.folded), [19000, 29000]);
});

test("a chat never folded says no count", () => {
  assert.equal(contextMapOf([point(1, 2000, 0, 9000), point(2, 3000, 0, 10000)])?.tidied, undefined);
});
