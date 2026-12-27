// While an agent looks through a long list for a chat others read, other people's requests go on.
import test from "node:test";
import assert from "node:assert/strict";
import { ownChat } from "../src/seams/own-chat.ts";
import { countLeft } from "../src/seams/shared-open.ts";
import { openPages, PAGED } from "../src/seams/open-pages.ts";

/** how often somebody else got a turn while this ran */
async function turnsDuring(work: () => Promise<unknown>): Promise<number> {
  let turns = 0;
  let on = true;
  const other = (): void => {
    if (!on) return;
    turns++;
    setImmediate(other);
  };
  setImmediate(other);
  await work();
  on = false;
  return turns;
}
const busy = (ms: number): void => {
  const until = performance.now() + ms;
  while (performance.now() < until);
};
const page = (cursor?: string) => {
  const n = Number(cursor ?? 0);
  return Promise.resolve({ rows: [{ id: `rec_${n}` }], ...(n < 9 ? { next: String(n + 1) } : {}) });
};
const all = (rows: unknown): Promise<unknown> => Promise.resolve(rows);

test("others get a turn between the parts of a count", async () => {
  let count: number | null = 0;
  const turns = await turnsDuring(async () => (count = await countLeft(page, all)));
  assert.equal(count, 10);
  assert.ok(turns >= 8, `${turns} turns`);
});

test("others get a turn between the parts a page of open rows is filled from", async () => {
  const pages = openPages({ now: () => 1, word: () => "next_1" });
  const turns = await turnsDuring(() => pages({ list: PAGED["records.query"]!, about: "a", limit: 50, offset: 0, page: (_size, cursor) => page(cursor), left: all }));
  assert.ok(turns >= 8, `${turns} turns`);
});

test("others get a turn while the rows of one part are checked, and every row is still judged", async () => {
  const chat = ownChat(
    () => async () => ({ thread: { threadId: "thr_a", starter: "usr_olivia", members: [{ kind: "person", id: "usr_mia" }] } }),
    () => false,
    {
      everyone: () => ["usr_olivia", "usr_mia"],
      nothingMissing: () => true,
      mayAll: (_people, _action, r) => {
        busy(3);
        return r.id !== "rec_7";
      },
    },
    { callAs: async () => undefined, madeIn: () => undefined },
  );
  const things = Array.from({ length: 40 }, (_, n) => ({ type: "record", id: `rec_${n}` }));
  let closed: unknown;
  const turns = await turnsDuring(async () => (closed = await chat.closed("usr_olivia", "thr_a", things)));
  assert.ok(turns >= 5, `${turns} turns`);
  assert.deepEqual(closed, [{ type: "record", id: "rec_7" }]);
});
