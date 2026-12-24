// A record's computed values are written in ONE transaction (modules/records/handlers/computed.ts recomputeRecord): every statement outside a transaction is a commit of its own (a disk sync) and a record
// of a firm's size ended with four to seven of them in a row, with the loop not given back between them. computed.larkin.test.ts measures the loop; this one counts the commits, so it needs no clock.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openRecords } from "../impl.ts";
import { backfillType, ensureComputedTables, recomputeRecord } from "../handlers/computed.ts";
import type { ComputedDef, ComputedEnv } from "../handlers/computed.ts";

const SPACE = "spc_aaaaaaaaaaaa";
const PERSON = Object.freeze({
  name: "person",
  label: "Person",
  fields: [
    { name: "name", kind: "text", label: "Name" },
    { name: "score", kind: "number", label: "Score" },
  ],
});
const MATTER = Object.freeze({
  name: "matter",
  label: "Matter",
  fields: [
    { name: "name", kind: "text", label: "Name" },
    { name: "people", kind: "link", many: true, to: "person", label: "People", inverse: { name: "matters" } },
    { name: "pad", kind: "text", label: "Pad" },
  ],
});
const DEFS: ComputedDef[] = [
  { key: "n", type: "rollup", options: { via: "people", field: "score", fn: "sum" } },
  { key: "first", type: "lookup", options: { via: "people", field: "name" } },
  { key: "label", type: "formula", options: { expr: "name" } },
];

async function world(people: number) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-computed-commit-")), "space.db");
  const rec = openRecords({ space: SPACE, path: file });
  await rec.store.define({ add_types: [PERSON, MATTER] as never });
  const ids: string[] = [];
  for (let i = 0; i < people; i++)
    ids.push(
      (await rec.store.create("person", `rec_a${i.toString(16).padStart(31, "0")}`, { name: `P${i}`, score: i % 7 }))
        .id,
    );
  // a matter whose data is over the heavy size, so the fill does it alone, outside a slice's savepoint
  const pad = "x".repeat(30_000);
  await rec.store.create("matter", `rec_b${(0).toString(16).padStart(31, "0")}`, {
    name: "M0",
    pad,
    people: ids.map((p) => ({ urn: `vyre://${SPACE}/person/${p}` })),
  });
  ensureComputedTables(rec.host.tx);
  const shapes = new Map([
    [
      "person",
      {
        key: "person",
        fields: [
          { key: "score", type: "number" },
          { key: "name", type: "text" },
        ],
      },
    ],
    [
      "matter",
      {
        key: "matter",
        fields: [
          { key: "name", type: "text" },
          { key: "people", type: "relation", options: { target: "person", many: true, inverse: "matters" } },
        ],
      },
    ],
  ]);
  // every statement the computing makes, with how deep in savepoints it was
  const log: Array<{ sql: string; depth: number }> = [];
  let depth = 0;
  const real = rec.host.tx;
  const seen = (sql: string): void => {
    log.push({ sql: sql.trim().replace(/\s+/g, " ").slice(0, 60), depth });
    if (/^SAVEPOINT/i.test(sql.trim())) depth++;
    else if (/^RELEASE/i.test(sql.trim())) depth--;
  };
  const tx = new Proxy(real, {
    get(t, k) {
      const v = (t as unknown as Record<string | symbol, unknown>)[k];
      if (k === "run" || k === "exec" || k === "all" || k === "get")
        return (sql: string, ...a: unknown[]) => {
          seen(sql);
          return (v as (...x: unknown[]) => unknown).call(t, sql, ...a);
        };
      return typeof v === "function" ? (v as (...x: unknown[]) => unknown).bind(t) : v;
    },
  });
  const env: ComputedEnv = {
    tx,
    store: rec.store,
    now: () => 1_800_000_000_000,
    defsOf: async (t) => (t === "matter" ? DEFS : []),
    shapes: async () => shapes as never,
  };
  return { rec, env, log };
}
const writes = (log: Array<{ sql: string; depth: number }>) =>
  log.filter((l) =>
    /^(INSERT INTO records_computed|DELETE FROM records_computed|UPDATE records_computed_job)/.test(l.sql),
  );

test("a record recomputed alone writes its values and its removal of stale ones in one transaction", async () => {
  const { rec, env, log } = await world(30);
  await recomputeRecord(env, "matter", `rec_b${(0).toString(16).padStart(31, "0")}`);
  const w = writes(log);
  assert.equal(w.filter((l) => l.sql.startsWith("INSERT")).length, DEFS.length, "one row per computed field");
  assert.ok(
    w.every((l) => l.depth > 0),
    `every write is inside a savepoint: ${JSON.stringify(w)}`,
  );
  assert.equal(log.filter((l) => /^SAVEPOINT/.test(l.sql)).length, 1, "one transaction for the record");
  rec.host.close();
});

test("a heavy record the fill does alone is written, with the cursor, in one transaction", async () => {
  const { rec, env, log } = await world(30);
  await backfillType(env, "matter");
  const w = writes(log).filter((l) => !l.sql.startsWith("DELETE FROM records_computed WHERE type = ? AND field"));
  const outside = w.filter(
    (l) =>
      l.depth === 0 &&
      !/^UPDATE records_computed_job SET cursor = \?, done = \?, state = 'done'|state = \?/.test(l.sql),
  );
  assert.deepEqual(
    outside.filter((l) => l.sql.startsWith("INSERT INTO records_computed (")),
    [],
    "no computed value is written outside a transaction",
  );
  const insideJob = w.filter((l) => l.sql.startsWith("UPDATE records_computed_job") && l.depth > 0);
  assert.ok(insideJob.length >= 1, "the fill's cursor moved in the record's own transaction");
  rec.host.close();
});
