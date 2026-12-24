// @loop-bound: this test asserts how long the event loop is held, so CI runs it in the loop-bound job on its own cores (check.yml), never in a shared shard (scripts/loop-bound.ts)
// Computed fields at a firm's shape (30 Nov 2026, the Larkin mini: records.computed ran 52 s in blocks of 10 to 20 s after the update): matters of 100 fields that link to thousands of people of 100 fields each, with a
// lookup and a rollup over the link. A backfill and a recompute of one record must give the loop back inside any one record's work, not only between records: no stretch over 50 ms.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openRecords } from "../impl.ts";
import { wallCeiling, watchHeld } from "../../../testkit/src/cpu-time.ts";
import { backfillType, ensureComputedTables, recomputeRecord } from "../handlers/computed.ts";
import type { ComputedDef, ComputedEnv } from "../handlers/computed.ts";

const SPACE = "spc_aaaaaaaaaaaa";
const WIDE = 100;
const PEOPLE = Number(process.env["COMPUTED_LARKIN_PEOPLE"] ?? 2_500);
const MATTERS = 12;
const words = (n: number): string => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");
const wide = (prefix: string) =>
  Array.from({ length: WIDE }, (_, i) => ({ name: `${prefix}${i}`, kind: "text", label: `${prefix} ${i}` }));
const PERSON = Object.freeze({
  name: "person",
  label: "Person",
  fields: [
    { name: "name", kind: "text", label: "Name" },
    { name: "score", kind: "number", label: "Score" },
    ...wide("p"),
  ],
});
const MATTER = Object.freeze({
  name: "matter",
  label: "Matter",
  fields: [
    { name: "name", kind: "text", label: "Name" },
    { name: "people", kind: "link", many: true, to: "person", label: "People", inverse: { name: "matters" } },
    ...wide("m"),
  ],
});
const DEFS: ComputedDef[] = [
  { key: "n", type: "rollup", options: { via: "people", field: "score", fn: "sum" } },
  { key: "first", type: "lookup", options: { via: "people", field: "name" } },
  { key: "label", type: "formula", options: { expr: "name" } },
];

test("a backfill of matters that link to thousands of 100-field people, and a recompute of one of them, never hold the loop over 50 ms", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vyre-computed-larkin-")), "space.db");
  const rec = openRecords({ space: SPACE, path: file });
  await rec.store.define({ add_types: [PERSON, MATTER] as never });
  const personIds: string[] = [];
  const body = Object.fromEntries(Array.from({ length: WIDE }, (_, i) => [`p${i}`, words(8)]));
  for (let i = 0; i < PEOPLE; i++) {
    const r = await rec.store.create("person", `rec_a${i.toString(16).padStart(31, "0")}`, {
      name: `P${i}`,
      score: i % 7,
      ...body,
    });
    personIds.push(r.id);
  }
  const mbody = Object.fromEntries(Array.from({ length: WIDE }, (_, i) => [`m${i}`, words(8)]));
  for (let i = 0; i < MATTERS; i++)
    await rec.store.create("matter", `rec_b${i.toString(16).padStart(31, "0")}`, {
      name: `M${i}`,
      people: personIds.map((p) => ({ urn: `vyre://${SPACE}/person/${p}` })),
      ...mbody,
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
  const env: ComputedEnv = {
    tx: rec.host.tx,
    store: rec.store,
    now: () => 1_800_000_000_000,
    defsOf: async (t) => (t === "matter" ? DEFS : []),
    shapes: async () => shapes as never,
  };
  const watch = watchHeld();
  let held = { cpuMs: 0, wallMs: 0 };
  try {
    await backfillType(env, "matter");
    const one = `rec_b${(0).toString(16).padStart(31, "0")}`;
    await recomputeRecord(env, "matter", one);
  } finally {
    held = watch.stop();
  }
  const filled = Number(
    rec.host.tx.get<{ c: number }>("SELECT count(*) AS c FROM records_computed WHERE type = 'matter' AND field = 'n'")!
      .c,
  );
  assert.equal(filled, MATTERS, "every matter has its rollup");
  console.log(`LARKIN computed: ${MATTERS} matters x ${PEOPLE} links, longest stretch ${Math.round(held.cpuMs)} ms of CPU`);
  assert.ok(held.cpuMs < 50, `the longest stretch the loop was held was ${Math.round(held.cpuMs)} ms of CPU (limit 50)`);
  assert.ok(held.wallMs < wallCeiling(50), `${Math.round(held.wallMs)} ms on the clock in one stretch, something hangs`);
  rec.host.close();
});
