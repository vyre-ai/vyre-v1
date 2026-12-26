// @reads /modules/records/migrations/0001_init.sql
// @reads /modules/records/migrations/0002_query.sql
// A value keeps the one who wrote it when a person only moves it: by merging two records, by undoing that, or by bringing back an earlier version. Who wrote the lead of a project decides what it opens.
import test from "node:test";
import assert from "node:assert/strict";
import { recordWriter } from "../../../kernel/src/store/records.ts";
import { openRecords } from "../impl.ts";
import { createHistoryHandlers } from "../handlers/history.ts";
import { createMergeHandlers, undoMerge } from "../handlers/merge.ts";
import { createReviewHandlers } from "../handlers/review.ts";

const PLAN = { name: "plan", label: "Plan", fields: [{ name: "title", kind: "text", label: "Title" }, { name: "lead", kind: "text", label: "Lead" }] };
const TESS = "usr_tess", BEN = "usr_ben", ANNA = "usr_anna", MIRA = "agt_mira";

async function kit() {
  let t = 1000;
  const rec = openRecords({ space: `sp_kept_${Math.random().toString(36).slice(2, 8)}`, clock: () => (t += 1000) });
  await rec.store.define({ add_types: [PLAN] as never });
  const deps = { tx: rec.host.tx, store: rec.store, writes: rec.handlers, space: "sp_kept", readLog: (q: never) => rec.host.store.read(q), now: () => t };
  const ctx = { trace: { traceId: "0123456789abcdef0123456789abcdef" }, principal: { kind: "person", id: ANNA }, actor: ANNA, emit: () => {}, authorize: () => ({ effect: "allow", reason: "ok" }) } as never;
  const as = <T>(actor: string, run: () => Promise<T>): Promise<T> => recordWriter.run({ actor }, run);
  const [review, history, merge] = [createReviewHandlers(deps as never), createHistoryHandlers(deps as never), createMergeHandlers(deps as never)];
  return {
    make: async (actor: string, fields: Record<string, unknown>) => (await as(actor, () => rec.handlers["records.create"](ctx, { type: "plan", fields }))).record.id,
    write: (actor: string, recordId: string, patch: Record<string, unknown>) => as(actor, () => rec.handlers["records.update"](ctx, { type: "plan", recordId, patch })),
    back: (recordId: string, n: number, by = ANNA) => as(by, () => history["records.restore_version"](ctx, { type: "plan", recordId, versionId: `ver_${n}` })),
    merge: (survivorId: string, other: string, picks: Record<string, string> = {}, by = ANNA) => as(by, () => merge["records.merge"](ctx, { type: "plan", survivorId, mergedIds: [other], picks })),
    undo: (survivorId: string, by = ANNA) => as(by, () => undoMerge(deps as never, ctx, { survivorId })),
    /** the lead, and who wrote it */
    lead: async (recordId: string) => [
      (await rec.store.get("plan", recordId))?.data["lead"],
      (await review["records.value_source"](ctx, { type: "plan", recordId, field: "lead" })).source.actor,
    ],
  };
}

test("a person who merges two records did not write the lead an agent wrote in one of them, picked or filled in", async () => {
  const k = await kit();
  const [kept, other] = [await k.make(ANNA, { title: "A" }), await k.make(MIRA, { title: "B", lead: TESS })];
  await k.merge(kept, other);
  assert.deepEqual(await k.lead(kept), [TESS, MIRA], "filled in");
  const [kept2, other2] = [await k.make(ANNA, { title: "A", lead: BEN }), await k.make(MIRA, { title: "B", lead: TESS })];
  await k.merge(kept2, other2, { lead: other2 });
  assert.deepEqual(await k.lead(kept2), [TESS, MIRA], "picked");
});

test("undoing a merge gives the old lead back with the one who wrote it", async () => {
  const k = await kit();
  const [kept, other] = [await k.make(MIRA, { title: "A", lead: TESS }), await k.make(ANNA, { title: "B", lead: BEN })];
  await k.merge(kept, other, { lead: other });
  assert.deepEqual(await k.lead(kept), [BEN, ANNA]);
  await k.undo(kept);
  assert.deepEqual(await k.lead(kept), [TESS, MIRA]);
  assert.deepEqual(await k.lead(other), [BEN, ANNA]);
});

test("a person who brings back an old version did not write the lead in it, also the second time and after a merge", async () => {
  const k = await kit();
  const id = await k.make(MIRA, { title: "A", lead: TESS }); // 1
  await k.write(ANNA, id, { title: "A2" }); // 2: Anna changed something else, the lead is still the agent's
  await k.write(ANNA, id, { lead: BEN }); // 3
  await k.back(id, 2); // 4
  assert.deepEqual(await k.lead(id), [TESS, MIRA]);
  await k.write(ANNA, id, { lead: BEN }); // 5
  await k.back(id, 4); // 6
  assert.deepEqual(await k.lead(id), [TESS, MIRA], "a version that was itself brought back");

  const [kept, other] = [await k.make(ANNA, { title: "C" }), await k.make(MIRA, { title: "D", lead: TESS })];
  await k.merge(kept, other); // 2
  await k.write(ANNA, kept, { lead: BEN }); // 3
  await k.back(kept, 2);
  assert.deepEqual(await k.lead(kept), [TESS, MIRA], "a version a merge made");
});

test("a lead a person writes with their own hand is theirs, also after an agent's was brought back", async () => {
  const k = await kit();
  const id = await k.make(MIRA, { title: "A", lead: TESS }); // 1
  await k.write(ANNA, id, { lead: BEN }); // 2
  await k.back(id, 1); // 3
  await k.write(ANNA, id, { lead: BEN }); // 4
  assert.deepEqual(await k.lead(id), [BEN, ANNA]);
  await k.write(ANNA, id, { lead: TESS }); // 5
  assert.deepEqual(await k.lead(id), [TESS, ANNA]);
  await k.write(ANNA, id, { lead: BEN }); // 6
  await k.back(id, 5);
  assert.deepEqual(await k.lead(id), [TESS, ANNA], "and stays theirs when that version comes back");
});

test("an agent that brings back, merges or undoes is the writer of the lead it moved: it can not hand out a choice a person once made", async () => {
  const k = await kit();
  const id = await k.make(ANNA, { title: "A", lead: TESS }); // 1
  await k.write(ANNA, id, { lead: BEN }); // 2: a person takes Tess off
  await k.back(id, 1, MIRA);
  assert.deepEqual(await k.lead(id), [TESS, MIRA], "brought back");

  const [kept, other] = [await k.make(ANNA, { title: "B", lead: BEN }), await k.make(ANNA, { title: "C", lead: TESS })];
  await k.merge(kept, other, { lead: other }, MIRA);
  assert.deepEqual(await k.lead(kept), [TESS, MIRA], "merged");

  const [kept2, other2] = [await k.make(ANNA, { title: "D", lead: TESS }), await k.make(ANNA, { title: "E", lead: BEN })];
  await k.merge(kept2, other2, { lead: other2 });
  await k.undo(kept2, MIRA);
  assert.deepEqual(await k.lead(kept2), [TESS, MIRA], "undone");
});
