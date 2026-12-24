// A key left started is never released by time (pass 2 of the review of v2-door, decision 3): it is listed for a person, and only a person who looked frees it.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { LogStore } from "../src/log/index.ts";
import { IDEM_TTL_MS, IdempotencyTable, STARTED } from "../src/idempotency/index.ts";

const T0 = 1_800_000_000_000;
const YEAR = 365 * 24 * 3600 * 1000;
const table = () => new IdempotencyTable(new LogStore({ db: new DatabaseSync(":memory:"), space: "sp_1" }).db);

test("a key left started is still there after a year, and a finished one is gone after thirty days", () => {
  const t = table();
  t.put("a|mail.send|k1", "a", "mail.send", { hash: "h", result: STARTED }, T0);
  t.put("a|mail.send|k2", "a", "mail.send", { hash: "h", result: { sent: true } }, T0);
  assert.deepEqual(t.get("a|mail.send|k1", T0 + YEAR)?.result, STARTED, "a repeat after any time still sees it started, so it is refused");
  assert.ok(t.get("a|mail.send|k2", T0 + IDEM_TTL_MS));
  assert.equal(t.get("a|mail.send|k2", T0 + IDEM_TTL_MS + 1), null);
});

test("a started key cannot be written over or purged by time, so the same send cannot run again", () => {
  const t = table();
  assert.equal(t.put("a|c|k", "a", "c", { hash: "h", result: STARTED }, T0), true);
  assert.equal(t.put("a|c|k", "a", "c", { hash: "h", result: { done: true } }, T0 + YEAR), false, "nothing rewrites it but the call that began it or a person");
  t.put("a|c|old", "a", "c", { hash: "h", result: { done: true } }, T0);
  assert.equal(t.purge(T0 + YEAR), 1, "the finished one is purged, the started one stays");
  assert.deepEqual(t.get("a|c|k", T0 + YEAR)?.result, STARTED);
});

test("the stuck keys are listed with who, what and since when, never the input; a person's clear frees one and leaves finished ones", () => {
  const t = table();
  t.put("a|mail.send|k1", "agt_a", "mail.send", { hash: "h", result: STARTED }, T0);
  t.put("a|mail.send|k2", "agt_a", "mail.send", { hash: "h", result: { sent: true } }, T0 + 10);
  t.put("a|old|k3", "agt_a", "old", { hash: "h", result: STARTED }, T0 - YEAR);
  assert.deepEqual(
    t.listStarted(T0 + 1000).map((r) => r.key),
    ["a|old|k3", "a|mail.send|k1"],
    "oldest first, however old",
  );
  assert.equal(t.release("a|mail.send|k2"), false, "a finished key is not cleared");
  assert.equal(t.release("a|mail.send|k1"), true);
  assert.deepEqual(t.listStarted(T0 + 1000).map((r) => r.key), ["a|old|k3"]);
});
