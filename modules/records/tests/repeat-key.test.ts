// A repeat key for a new record belongs to who sent it, is still known after a restart, and never makes two.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openRecords } from "../impl.ts";
import { createRecordsHandlers, repeatKeys } from "../handlers/index.ts";
import type { Store } from "../../../kernel/src/store/types.ts";
import { ITEM } from "../fixtures/seed.ts";

const DAY = 24 * 60 * 60 * 1000;
const by = (id: string, actingFor?: string) => ({ trace: { traceId: "0123456789abcdef0123456789abcdef", spanId: "0123456789abcdef" }, emit: () => {}, principal: { id }, actingFor });

function open(file: string, o: { now?: () => number; store?: (s: Store) => Store } = {}) {
  const rec = openRecords({ space: "sp_repeat", path: file });
  const store = o.store?.(rec.store) ?? rec.store;
  const h = createRecordsHandlers({ store, meta: () => ({ label: 0, holds: 0 }), repeats: repeatKeys(rec.host.tx, o.now ?? Date.now) });
  const save = async (who: ReturnType<typeof by>, name: string, idempotencyKey = "k") => (await h["records.create"](who, { type: "item", fields: { name, code: name }, idempotencyKey })).record;
  const count = async () => (await rec.store.query("item", { page: { limit: 50 } })).rows.length;
  return { rec, h, save, count };
}
const file = (t: { after(f: () => void): void }): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "repeat-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, "s.db");
};

test("each sender has their own, also an agent for each person it works for", async (t) => {
  const s = open(file(t));
  await s.rec.store.define({ add_types: [ITEM] });
  const who = [by("usr_maya"), by("usr_tess"), by("agt_1", "usr_maya"), by("agt_1", "usr_tess")];
  const ids: string[] = [];
  for (const [i, w] of who.entries()) ids.push((await s.save(w, `n${i}`)).id);
  assert.equal(new Set(ids).size, 4);
  for (const [i, w] of who.entries()) assert.equal((await s.save(w, `n${i}`)).id, ids[i]);
  assert.equal(await s.count(), 4);
});

test("two at once make one record", async (t) => {
  const s = open(file(t));
  await s.rec.store.define({ add_types: [ITEM] });
  const all = await Promise.all([1, 2, 3].map(() => s.save(by("usr_maya"), "Pier")));
  assert.equal(new Set(all.map((r) => r.id)).size, 1);
  assert.equal(await s.count(), 1);
});

test("stopped after the record was made and before the answer: the repeat after a restart gives that record", async (t) => {
  const f = file(t);
  const first = open(f, { store: (s) => ({ ...s, create: async (...a) => { await s.create(...a); throw new Error("stopped"); } }) });
  await first.rec.store.define({ add_types: [ITEM] });
  await assert.rejects(first.save(by("usr_maya"), "Pier"), /stopped/);
  const again = open(f);
  assert.equal((await again.save(by("usr_maya"), "Pier")).fields["name"], "Pier");
  assert.equal(await again.count(), 1);
});

test("a refused record leaves the key free, a deleted one makes a new record, and a key older than a month is forgotten", async (t) => {
  let now = 100 * DAY;
  const s = open(file(t), { now: () => now });
  await s.rec.store.define({ add_types: [ITEM] });
  await assert.rejects(s.h["records.create"](by("usr_maya"), { type: "item", fields: { nope: 1 }, idempotencyKey: "k" }));
  const made = await s.save(by("usr_maya"), "Pier");
  await s.h["records.delete"](by("usr_maya"), { type: "item", recordId: made.id });
  const second = await s.save(by("usr_maya"), "Pier");
  assert.notEqual(second.id, made.id);
  assert.equal((await s.save(by("usr_maya"), "Pier")).id, second.id);
  now += 31 * DAY;
  assert.notEqual((await s.save(by("usr_maya"), "Other")).id, second.id);
});
