// The clean-up of old job cards reads every message of the company. It is done once for each database, also when each call brings a new handle, as the server does it.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { scopedDb } from "../../../host/src/ctx/db.ts";
import { openDb } from "../../../host/src/daemon/sqlite.ts";
import { ensure } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { flushSeats } from "../handlers/reach-door.ts";

const readsAll = /FROM chat_message WHERE blocks LIKE/;

function counted() {
  const real = openDb(":memory:");
  const seen = { reads: 0 };
  const raw = {
    all: (sql: string, ...args: unknown[]) => {
      if (readsAll.test(sql)) seen.reads++;
      return real.all(sql, ...args);
    },
    run: (sql: string, ...args: unknown[]) => real.run(sql, ...args),
  };
  const call = () => flushSeats(async (ctx) => ensure(ctx.db))({ db: scopedDb("chat", raw, "0".repeat(32)) } as unknown as ChatCtx, {});
  return { seen, call };
}

test("many chat calls on one database read all messages for old job cards once", async () => {
  const w = counted();
  for (let i = 0; i < 5; i++) await w.call();
  assert.equal(w.seen.reads, 1);
});

test("another database in the same process gets its own clean-up", async () => {
  const one = counted();
  const two = counted();
  await one.call();
  await two.call();
  assert.deepEqual([one.seen.reads, two.seen.reads], [1, 1]);
});
