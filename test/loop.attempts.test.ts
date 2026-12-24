import test from "node:test";
import assert from "node:assert/strict";
import { quietOnce, ATTEMPTS } from "./support/loop-attempts.ts";

const goes = (answers: (string | null)[]) => {
  const seen: number[] = [];
  return { seen, attempt: async (n: number) => (seen.push(n), answers[n - 1] ?? null) };
};

test("a quiet go ends it: a machine that was busy once is not a fault", async () => {
  const g = goes(["block 120 ms", null]);
  await quietOnce("warm", g.attempt);
  assert.deepEqual(g.seen, [1, 2]);
});

test("a stall that shows on every go fails, with each go in the message", async () => {
  const g = goes(["block 1 ms", "block 2 ms", "block 3 ms"]);
  await assert.rejects(quietOnce("warm", g.attempt), /all 3 goes[\s\S]*block 1 ms[\s\S]*block 2 ms[\s\S]*block 3 ms/);
  assert.equal(g.seen.length, ATTEMPTS);
});

test("anything but a pause fails at once", async () => {
  let n = 0;
  await assert.rejects(quietOnce("warm", async () => (n++, Promise.reject(new Error("500")))), /500/);
  assert.equal(n, 1);
});
