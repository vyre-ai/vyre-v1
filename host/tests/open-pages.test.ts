// A page of records for a chat others read is filled with open rows only, and says there is more only when more open ones follow.
import test from "node:test";
import assert from "node:assert/strict";
import { PAGED, openPages } from "../src/seams/open-pages.ts";

/** A table: "o" is a row everybody may open, "x" one that is closed to somebody. The store gives its own cursor, bound to the size of the page. */
function table(rows: string) {
  let at = 1_000;
  let n = 0;
  const all = [...rows].map((k, i) => ({ id: `rec_${i}`, k }));
  const ask = openPages({ now: () => at, word: () => `w${++n}` });
  const page = async (limit: number, cursor?: string): Promise<unknown> => {
    const [size, from] = (cursor ?? `${limit}:0`).split(":").map(Number) as [number, number];
    assert.equal(size, limit, "the store refuses a cursor of another size");
    return { rows: all.slice(from, from + limit), ...(from + limit < all.length ? { next: `${limit}:${from + limit}` } : {}), total: all.length };
  };
  const list = PAGED["records.query"]!;
  const left = async (got: unknown): Promise<unknown> => ({ rows: (got as { rows: { k: string }[] }).rows.filter((r) => r.k === "o") });
  return {
    later: (ms: number) => void (at += ms),
    ask: (limit: number, cursor?: string, offset = 0, about = "q") => ask({ list, about, limit, offset, cursor, page, left }),
    open: all.filter((r) => r.k === "o").map((r) => r.id),
  };
}
type Page = { rows: { id: string }[]; next?: string; total?: number };

test("asked for one row, a guess that finds only closed rows is a guess that finds nothing", async () => {
  assert.deepEqual(await table("xxx").ask(1), await table("").ask(1));
  assert.deepEqual(await table("x".repeat(350)).ask(1), await table("").ask(1), "over many pages of the store too");
});
test("closed rows before, between and after the open ones change nothing", async () => {
  const seen = async (rows: string, limit: number): Promise<[number, boolean][]> => {
    const t = table(rows);
    const out: [number, boolean][] = [];
    for (let cursor: string | undefined, go = true; go; ) {
      const p = (await t.ask(limit, cursor)) as Page;
      out.push([p.rows.length, p.next !== undefined]);
      cursor = p.next;
      go = cursor !== undefined;
    }
    return out;
  };
  for (const limit of [1, 2, 3, 200]) assert.deepEqual(await seen("xoxxo" + "x".repeat(230) + "oox", limit), await seen("oooo", limit));
});
test("a full page of open rows is read once: whether more follow is seen in the same look", async () => {
  const sizes: number[] = [];
  const all = Array.from({ length: 700 }, (_, i) => ({ id: `rec_${i}` }));
  const ask = openPages({ now: () => 1, word: () => "w" });
  const page = async (size: number, from = "0"): Promise<unknown> => {
    sizes.push(size);
    return { rows: all.slice(Number(from), Number(from) + size), next: String(Number(from) + size) };
  };
  const got = (await ask({ list: PAGED["records.query"]!, about: "q", limit: 200, offset: 0, page, left: async (rows) => rows })) as Page;
  assert.equal(got.rows.length, 200);
  assert.equal(got.next, "w");
  assert.equal(sizes.length, 1);
});
test("a page that is exactly full is the last one when only closed rows follow, however many", async () => {
  for (const limit of [1, 100, 200]) {
    const full = "o".repeat(limit);
    const last = (await table(full + "x".repeat(900)).ask(limit)) as Page;
    assert.equal(last.rows.length, limit);
    assert.equal(last.next, undefined, `${limit} rows: nothing open follows`);
    const more = (await table(full + "x".repeat(900) + "o").ask(limit)) as Page;
    assert.notEqual(more.next, undefined, `${limit} rows: an open one follows`);
  }
});
test("the pages together give every open row once, in order", async () => {
  const t = table("xo".repeat(180) + "ooo" + "x".repeat(120) + "o");
  for (const limit of [1, 7, 100, 130]) {
    const got: string[] = [];
    let cursor: string | undefined;
    do {
      const p = (await t.ask(limit, cursor)) as Page;
      got.push(...p.rows.map((r) => r.id));
      cursor = p.next;
    } while (cursor !== undefined);
    assert.deepEqual(got, t.open);
  }
});
test("rows passed over are open rows, so where a closed one stands can not be measured", async () => {
  const ids = async (rows: string): Promise<number> => ((await table(rows).ask(1, undefined, 1)) as Page).rows.length;
  assert.equal(await ids("xo"), await ids("o"));
  assert.equal(await ids("xoxo"), 1);
});
test("how many there are is said only of all of them, and counts only the open ones", async () => {
  assert.equal(((await table("oxo").ask(5)) as Page).total, 2);
  assert.equal(((await table("oxo").ask(1)) as Page).total, undefined);
});
test("a cursor is a word that says nothing, for the same question, for an hour", async () => {
  const t = table("oxo");
  const { next } = (await t.ask(1)) as Page;
  assert.doesNotMatch(next!, /rec_|:/);
  assert.equal(await t.ask(1, next, 0, "another question"), "lost");
  assert.equal(await t.ask(1, "1:0"), "lost", "the cursor of the store itself is not taken");
  assert.equal(((await t.ask(1, next)) as Page).rows.length, 1);
  t.later(3_600_000);
  assert.equal(await t.ask(1, next), "lost");
});
test("more closed rows than can be passed over is said, not shown as an end", async () => {
  assert.equal(await table("x".repeat(4_100) + "o").ask(1), "many");
});
test("a list with rows under another name keeps what else it says, and its rows go by their own id", async () => {
  const all = [..."xoxo"].map((k, i) => ({ threadId: `<t${i}>`, k }));
  const ask = openPages({ now: () => 1, word: () => "w" });
  const one = (cursor?: string): Promise<unknown> =>
    ask({
      list: PAGED["inbox.list_by_thread"]!, about: "q", limit: 1, offset: 0, cursor,
      page: async (size, from = "0") => ({ threads: all.slice(Number(from), Number(from) + size), showing: "Email threads", total: all.length }),
      left: async (got) => ({ threads: (got as { threads: { k: string }[] }).threads.filter((r) => r.k === "o") }),
    });
  assert.deepEqual(await one(), { threads: [{ threadId: "<t1>", k: "o" }], showing: "Email threads", next: "w" });
  assert.deepEqual(await one("w"), { threads: [{ threadId: "<t3>", k: "o" }], showing: "Email threads" });
});
