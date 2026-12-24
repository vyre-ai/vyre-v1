// A line an agent waits for in a running command: a watch is a row that remembers where it has looked, a line that was on the screen before is not a match, the command's own echo is not, a line that
// arrives is, once; it ends with its command, its terminal and its armer, and does nothing when none is armed.
import test from "node:test";
import assert from "node:assert/strict";
import { armLineWatch, BOOT, countLines, disarmLineWatch, dropWatchesOf, hasMatch, sweepLineWatches, WATCH_KEEP_MS } from "../line-watch.ts";
import type { Ending } from "../line-watch.ts";
import type { Db } from "../projections.ts";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
function db(): Db {
  const s = new DatabaseSync(":memory:");
  return {
    run: (sql: string, ...args: unknown[]) => ({ changes: Number(s.prepare(sql).run(...(args as never[])).changes) }),
    all: (sql: string, ...args: unknown[]) => s.prepare(sql).all(...(args as never[])),
  } as unknown as Db;
}
const NOW = 1_000_000;
const watch = { watchId: "wch_1", terminalId: "trm_1", runId: "run_1", armer: "usr_ana", needle: "Server ready", command: "./start.sh --wait-for 'Server ready'", after: 10, now: NOW };

/** A terminal that keeps every line it ever printed, and gives the lines after a cursor like the host does. */
function terminal(first: string[] = []) {
  const lines = [...first];
  return {
    print: (...l: string[]) => void lines.push(...l),
    read: async (_t: string, after: number) => ({ text: lines.slice(after).join("\n"), next: lines.length }),
    size: () => lines.length,
  };
}

test("the words count in any case; the echo of the command is not a match; a line that is only a piece of the command is", () => {
  assert.equal(countLines("a\nserver READY on 3000\nb\nServer ready again", "Server ready"), 2);
  assert.equal(hasMatch("$ ./start.sh --wait-for 'Server ready'", "Server ready", "./start.sh --wait-for 'Server ready'"), false, "the echo");
  assert.equal(hasMatch("$ ./start.sh --wait-for 'Server ready'\nServer ready on 3000", "Server ready", "./start.sh --wait-for 'Server ready'"), true);
  assert.equal(hasMatch("nothing", "Server ready", "x"), false);
  assert.equal(hasMatch("x", "", "x"), false);
});

test("a watch ends once, when the line first appears after the cursor it was armed at, and is gone after", async () => {
  const d = db();
  const t = terminal(Array.from({ length: 10 }, (_, i) => `old ${i}`));
  armLineWatch(d, { ...watch, after: t.size() });
  const got: Ending[] = [];
  const pass = (at: number): Promise<number> => sweepLineWatches(d, at, t.read, (e) => got.push(e));
  t.print("$ " + watch.command, "building...", "compiled 1 of 9");
  assert.equal(await pass(NOW + 5_000), 0, "the echo and the build are not it");
  t.print("Server ready on port 3000");
  assert.equal(await pass(NOW + 10_000), 1);
  assert.deepEqual(got, [{ watchId: "wch_1", terminalId: "trm_1", runId: "run_1", matched: true }]);
  assert.equal(await pass(NOW + 15_000), 0, "ended: it does not match again");
});

test("a line on the screen before the command began is not a match, and old lines scrolling out never hide a new one", async () => {
  const d = db();
  const t = terminal(["Server ready (an earlier run)", "$ node server.js"]);
  armLineWatch(d, { ...watch, command: "node server.js", after: t.size() });
  const got: Ending[] = [];
  assert.equal(await sweepLineWatches(d, NOW + 1, t.read, (e) => got.push(e)), 0, "the old line is before the cursor");
  // 600 lines of output with no match: more than any window of the screen: the cursor moves on
  t.print(...Array.from({ length: 600 }, (_, i) => `compiling ${i}`));
  assert.equal(await sweepLineWatches(d, NOW + 2, t.read, (e) => got.push(e)), 0);
  t.print("Server ready on port 3000");
  assert.equal(await sweepLineWatches(d, NOW + 3, t.read, (e) => got.push(e)), 1, "and the new one is found");
});

test("a watch reads only what came after where it last looked", async () => {
  const d = db();
  const t = terminal();
  armLineWatch(d, { ...watch, after: 0 });
  const asked: number[] = [];
  const read = async (id: string, after: number): Promise<{ text: string; next: number }> => (asked.push(after), t.read(id, after));
  t.print("a", "b", "c");
  await sweepLineWatches(d, NOW + 1, read, () => undefined);
  t.print("d");
  await sweepLineWatches(d, NOW + 2, read, () => undefined);
  assert.deepEqual(asked, [0, 3]);
});

test("two commands in one Run each keep their own watch", async () => {
  const d = db();
  const t = terminal();
  armLineWatch(d, { ...watch, watchId: "wch_run_1_7", needle: "first ready", command: "a", after: 0 });
  armLineWatch(d, { ...watch, watchId: "wch_run_1_8", needle: "second ready", command: "b", after: 0 });
  t.print("second ready");
  const got: Ending[] = [];
  await sweepLineWatches(d, NOW + 1, t.read, (e) => got.push(e));
  assert.deepEqual(got.map((e) => e.watchId), ["wch_run_1_8"]);
  assert.equal((d.all("SELECT COUNT(*) AS n FROM terminal_line_watches") as Array<{ n: number }>)[0]!.n, 1, "the first is still watching");
});

test("a watch ends with its command, and past a day it ends by itself", async () => {
  const d = db();
  armLineWatch(d, watch);
  disarmLineWatch(d, "wch_1");
  assert.equal(await sweepLineWatches(d, NOW, async () => ({ text: "Server ready", next: 99 }), () => assert.fail("the command ended")), 0);
  armLineWatch(d, { ...watch, watchId: "wch_2" });
  assert.equal(await sweepLineWatches(d, NOW + WATCH_KEEP_MS + 1, async () => ({ text: "Server ready", next: 99 }), () => assert.fail("past its day")), 0);
  assert.equal((d.all("SELECT COUNT(*) AS n FROM terminal_line_watches") as Array<{ n: number }>)[0]!.n, 0);
});

test("a terminal that cannot be read is tried again next pass", async () => {
  const d = db();
  armLineWatch(d, watch);
  assert.equal(await sweepLineWatches(d, NOW + 1, async () => null, () => assert.fail("not read")), 0);
  assert.equal(await sweepLineWatches(d, NOW + 2, async () => ({ text: "Server ready", next: 11 }), () => undefined), 1);
});

test("a closed terminal ends the watch, saying so and never matched; the person who armed it leaving drops it", async () => {
  const d = db();
  armLineWatch(d, watch);
  const got: Ending[] = [];
  assert.equal(await sweepLineWatches(d, NOW + 1, async () => assert.fail("a closed terminal is not read"), (e) => got.push(e), () => false), 1);
  assert.deepEqual(got, [{ watchId: "wch_1", terminalId: "trm_1", runId: "run_1", matched: false, why: "closed" }]);
  armLineWatch(d, watch);
  armLineWatch(d, { ...watch, watchId: "wch_2", armer: "usr_ben" });
  assert.equal(dropWatchesOf(d, "usr_ana"), 1);
  assert.equal((d.all("SELECT armer FROM terminal_line_watches") as Array<{ armer: string }>)[0]!.armer, "usr_ben");
});

test("a watch left by an earlier process is dropped, never ended by words that came later", async () => {
  const d = db();
  armLineWatch(d, watch);
  d.run("UPDATE terminal_line_watches SET boot = 'boot_old'");
  assert.notEqual(BOOT, "boot_old");
  assert.equal(await sweepLineWatches(d, NOW + 1, async () => ({ text: "Server ready", next: 99 }), () => assert.fail("a stale watch")), 0);
  assert.equal((d.all("SELECT COUNT(*) AS n FROM terminal_line_watches") as Array<{ n: number }>)[0]!.n, 0);
});

test("with no watch armed a pass does nothing: no screen is read and nothing is said", async () => {
  const d = db();
  let reads = 0;
  const n = await sweepLineWatches(d, NOW, async () => (reads++, { text: "Server ready", next: 1 }), () => assert.fail("nothing is armed"));
  assert.equal(n, 0);
  assert.equal(reads, 0);
});
