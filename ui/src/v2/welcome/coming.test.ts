// While old chats come in: the count a person is shown, and at the end the names of those that did not come.
import test from "node:test";
import assert from "node:assert/strict";
import { bring, goOnBringing, type ChatFinder } from "./bring.ts";
import { watch, type Coming } from "../coming.ts";

const src = (i: number) => ({ provider: "claude", sessionId: `s${i}`, sessionKey: `claude:${i}`, cwd: `/home/a/project-${i}`, title: i === 1 ? "Fix the invoice" : null, updatedAt: String(1_700_000_000_000 + i * 60_000) });
const all = [0, 1, 2, 3].map(src);

function computer() {
  const kept = new Map<string, string>();
  const line = { open: true, refuses: new Set<string>(), empty: "", hold: false };
  const finder = {
    now: () => 1_800_000_000_000,
    pause: (ms: number) => (line.hold && ms ? new Promise<void>(() => {}) : Promise.resolve()),
    keep: () => ({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) }),
    discover: async () => all,
    preview: async (s: { sessionId: string }) => ({ sourceSessionId: s.sessionId, startedAt: 1, messages: s.sessionId === line.empty ? [] : [{ sourceMessageId: "m", role: "user", text: "hello", at: 1 }] }),
  } as unknown as ChatFinder;
  const call = async (_cap: string, input: unknown) => {
    if (!line.open || line.refuses.has((input as { sourceKey: string }).sourceKey)) throw new Error("no line");
    return {};
  };
  const seen: Coming[] = [];
  const stop = watch((c) => c && seen.push(c));
  seen.length = 0; // what an earlier test left standing
  const last = () => seen.at(-1)!;
  const settle = () => new Promise((done) => setImmediate(done));
  return { finder, call, line, seen, stop, last, settle };
}

test("the count goes up one chat at a time and ends at all of them", async () => {
  const c = computer();
  await bring(c.finder, c.call, all as never);
  await c.settle();
  assert.deepEqual([...new Set(c.seen.filter((s) => s.state === "running").map((s) => `${s.in} of ${s.total}`))], ["0 of 4", "1 of 4", "2 of 4", "3 of 4", "4 of 4"]);
  assert.deepEqual([c.last().state, c.last().in, c.last().total, c.last().missed], ["ended", 4, 4, []]);
  c.stop();
});

test("those that never get through are named at the end, and Try again brings them", async () => {
  const c = computer();
  c.line.refuses = new Set(["claude:1", "claude:3"]);
  await bring(c.finder, c.call, all as never);
  await c.settle();
  assert.deepEqual([c.last().state, c.last().in, c.last().total], ["ended", 2, 4]);
  assert.deepEqual(c.last().missed, ["project-3", "Fix the invoice"]);
  c.line.refuses = new Set();
  const again = c.last().again;
  again();
  again(); // a second press while it runs does nothing
  assert.equal(c.last().state, "running");
  await c.settle();
  assert.deepEqual([c.last().state, c.last().in, c.last().total, c.last().missed], ["ended", 4, 4, []]);
  assert.equal(c.seen.filter((s) => s.state === "ended").length, 2);
  c.stop();
});

test("while the line is down it says it is waiting, and a new start counts on from where it was", async () => {
  const c = computer();
  c.line.refuses = new Set(["claude:1", "claude:0"]);
  c.line.hold = true;
  await bring(c.finder, c.call, all as never);
  await c.settle();
  assert.deepEqual([c.last().state, c.last().in, c.last().total], ["waiting", 2, 4]);
  c.line.refuses = new Set();
  c.seen.length = 0;
  await goOnBringing(c.finder, c.call);
  assert.deepEqual([c.seen[0]!.total, c.seen[0]!.in > 0], [4, true]);
  c.stop();
});

test("a chat with nothing said in it is not counted", async () => {
  const c = computer();
  c.line.empty = "s2";
  await bring(c.finder, c.call, all as never);
  await c.settle();
  assert.deepEqual([c.last().in, c.last().total], [3, 3]);
  c.stop();
});
