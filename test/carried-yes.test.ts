// A kept yes to carried words ends after a day, and a restart does not renew it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { carriedYeses } from "../host/src/gateway/carried-yes.ts";

const HOUR = 60 * 60 * 1000;

test("a kept yes holds for a day and then is asked again, across a restart too", () => {
  const sql = new DatabaseSync(":memory:");
  const db = () => ({ all: (q: string, ...a: unknown[]) => sql.prepare(q).all(...(a as string[])), run: (q: string, ...a: unknown[]) => sql.prepare(q).run(...(a as string[])) });
  let now = 1_000_000;
  carriedYeses(db, () => now).set("who/action/where", ["file:a"]);
  now += 23 * HOUR;
  assert.deepEqual(carriedYeses(db, () => now).get("who/action/where"), ["file:a"]);
  now += 2 * HOUR;
  assert.equal(carriedYeses(db, () => now).get("who/action/where"), undefined);
  carriedYeses(db, () => now).set("who/action/where", ["file:b"]);
  assert.deepEqual(carriedYeses(db, () => now).get("who/action/where"), ["file:b"]);
});

test("a yes to something new does not make an older yes young again", () => {
  const sql = new DatabaseSync(":memory:");
  const db = () => ({ all: (q: string, ...a: unknown[]) => sql.prepare(q).all(...(a as string[])), run: (q: string, ...a: unknown[]) => sql.prepare(q).run(...(a as string[])) });
  let now = 1_000_000;
  const yeses = carriedYeses(db, () => now);
  yeses.set("who/action/where", ["file:a"]);
  now += 23 * HOUR;
  yeses.set("who/action/where", [...(yeses.get("who/action/where") ?? []), "file:b"]);
  now += 2 * HOUR;
  assert.deepEqual(yeses.get("who/action/where"), ["file:b"]);
});
