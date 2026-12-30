// A dropped type or field whose name is used again: the old values still leave every change log, and what was written under the name since stays.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bootHour } from "./support/member-hour.ts";

interface Out { rows: { id: string; fields: Record<string, unknown> }[]; items: { destructive?: boolean; itemKey: string }[]; previewToken: string }

const def = (fields: string[]) => ({
  title: "T", plural: "Ts", icon: "table", titleField: "name",
  fields: ["name", ...fields].map((key) => ({ key, type: "text", title: key })),
});

test("the purge removes old values under a name in use again and keeps the new ones", async (t) => {
  const h = await bootHour("purge-reused");
  t.after(() => h.stop());
  let n = 0;
  const call = (c: string, input: Record<string, unknown>) => h.owner.call(c, { idempotencyKey: `r-${++n}`, ...input } as never) as Promise<Out>;
  const read = (c: string, input: Record<string, unknown>) => h.owner.call(c, input as never) as Promise<Out>;
  const apply = (op: unknown) => call("schema.apply", { ops: [op] });
  const destroy = async (op: unknown) => {
    const diff = await read("schema.diff", { ops: [op] });
    await call("schema.apply", { ops: [op], previewToken: diff.previewToken, confirm: diff.items.filter((i) => i.destructive).map((i) => i.itemKey) });
  };
  const upsert = (type: string, row: Record<string, unknown>) => call("records.bulk_upsert", { type, match: ["name"], rows: [row], runAutomations: false });
  const settle = async () => { for (let i = 0; i < 4; i++) await h.d.hooks?.pump?.(); };

  // a type: dropped, then made again
  await apply({ op: "type.create", type: "rt_again", def: def(["note"]) });
  await upsert("rt_again", { name: "first", note: "zzgonetype" });
  await settle();
  // a field: dropped, then added again, on a record that stays
  await apply({ op: "type.create", type: "rt_stays", def: def(["code", "other"]) });
  await upsert("rt_stays", { name: "one", code: "zzgonefield", other: "zzstayother" });
  await settle();
  // a field whose name another field is renamed into, on a record that sits in the Trash
  await apply({ op: "type.create", type: "rt_moved", def: def(["old", "fresh"]) });
  await upsert("rt_moved", { name: "binned", old: "zzgoneold", fresh: "zzmoved" });
  await settle();
  const binned = (await read("records.query", { type: "rt_moved", limit: 10 })).rows[0];
  await call("records.delete", { type: "rt_moved", recordId: binned.id });
  // records in the Trash when their field is deleted: one restored before the name is used again, one after
  await apply({ op: "type.create", type: "rt_bin", def: def(["code"]) });
  await upsert("rt_bin", { name: "early", code: "zzbinearly" });
  await upsert("rt_bin", { name: "late", code: "zzbinlate" });
  // a record restored after its field was deleted, the name never used again
  await apply({ op: "type.create", type: "rt_plain", def: def(["code"]) });
  await upsert("rt_plain", { name: "plain", code: "zzbinplain" });
  // a saved view holding a value of a deleted field, the name used again
  await apply({ op: "type.create", type: "rt_view", def: def(["code"]) });
  await upsert("rt_view", { name: "seen", code: "x" });
  await call("views.save", { type: "rt_view", kind: "table", title: "before", filter: { field: "code", op: "eq", value: "zzgoneview" } });
  await settle();
  const idOf = async (type: string, name: string) => (await read("records.query", { type, limit: 10 })).rows.find((r) => r.fields.name === name)!.id;
  const early = await idOf("rt_bin", "early"), late = await idOf("rt_bin", "late"), plain = await idOf("rt_plain", "plain");
  for (const [type, recordId] of [["rt_bin", early], ["rt_bin", late], ["rt_plain", plain]]) await call("records.delete", { type, recordId });
  await settle();
  for (const type of ["rt_bin", "rt_plain", "rt_view"]) await destroy({ op: "field.drop", type, field: "code" });
  await call("records.restore", { type: "rt_bin", recordId: early });
  await call("records.restore", { type: "rt_plain", recordId: plain });
  await settle();
  for (const type of ["rt_bin", "rt_view"]) await apply({ op: "field.add", type, field: "code", def: { type: "text", title: "code" } });
  await call("records.restore", { type: "rt_bin", recordId: late });
  await call("views.save", { type: "rt_view", kind: "table", title: "after", filter: { field: "code", op: "eq", value: "zzstayview" } });
  await settle();
  for (const r of (await read("records.query", { type: "rt_bin", limit: 10 })).rows) assert.equal(r.fields.code, undefined, `${String(r.fields.name)}: the deleted value does not come back`);
  await destroy({ op: "field.drop", type: "rt_moved", field: "old" });
  await destroy({ op: "field.rename", type: "rt_moved", field: "fresh", newKey: "old" });
  await destroy({ op: "type.drop", type: "rt_again" });
  await destroy({ op: "field.drop", type: "rt_stays", field: "code" });
  await apply({ op: "type.create", type: "rt_again", def: def(["note"]) });
  await upsert("rt_again", { name: "second", note: "zzstaytype" });
  await apply({ op: "field.add", type: "rt_stays", field: "code", def: { type: "text", title: "code" } });
  await upsert("rt_stays", { name: "one", code: "zzstayfield" });
  await settle();

  const db = (file: string) => new DatabaseSync(path.join(h.dir, file));
  const space = db("space.db");
  space.exec("PRAGMA busy_timeout = 5000");
  assert.equal(space.prepare("UPDATE sc_trash SET expires_at = 1").run().changes, 6);
  // a lost edit of the old field and one of the new field that has its name
  const lost = space.prepare("INSERT INTO records_field_history (type, id, field, value, hlc, actor, seq, reason) VALUES ('rt_stays', 'x', 'code', ?, ?, 'x', 1, 'x')");
  lost.run("zzgonehistory", "000000000001");
  lost.run("zzstayhistory", `${(Date.now() + 1000).toString(16).padStart(12, "0")}-x`);
  space.close();
  /** every place that holds the word, as `file:table`; a log entry also by its number, so its time and author count as kept only while the entry itself is */
  const holding = (word: string): string[] => {
    const out: string[] = [];
    for (const [file, table] of [["events.db", "events"], ["events.db", "idempotency"], ["space.db", "events"], ["space.db", "rs_changes"], ["space.db", "sync_changes"], ["space.db", "sync_rows"], ["space.db", "records_field_history"], ["space.db", "sc_views"]] as const) {
      const d = db(file);
      d.exec("PRAGMA busy_timeout = 5000");
      const rows = d.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];
      const has = rows.filter((r) => Object.values(r).some((v) => (v instanceof Uint8Array ? Buffer.from(v).toString() : String(v)).includes(word)));
      if (has.length) out.push(`${file}:${table}`);
      if (table === "events") out.push(...has.map((r) => `${file}:${table}:${String(r.seq)}`));
      d.close();
    }
    return out;
  };
  const stayed = ["zzstaytype", "zzstayfield", "zzstayview", "zzstayhistory"].map((word) => [word, holding(word)] as const);
  // one run works for two seconds; on a busy machine the last entries wait for the next
  const waiting = (): number => {
    const d = db("space.db");
    d.exec("PRAGMA busy_timeout = 5000");
    const n = Number((d.prepare("SELECT count(*) AS n FROM sc_trash WHERE restored_at IS NULL AND expires_at <= 1").get() as { n: number }).n);
    d.close();
    return n;
  };
  for (let i = 0; i < 20 && waiting() > 0; i++) await h.d.hooks!.runPeriodic("schema.trash_purge");
  assert.equal(waiting(), 0, "every expired entry was cleaned");
  await settle();
  // written after the delete: nothing of it leaves any log
  for (const [word, places] of stayed) {
    const now = new Set(holding(word));
    assert.deepEqual(places.filter((p) => !now.has(p)), [], `${word} is where it was`);
  }

  assert.deepEqual(holding("zzbinearly"), [], "a record restored before the name was used again");
  assert.deepEqual(holding("zzbinlate"), [], "a record restored after the name was used again");
  assert.deepEqual(holding("zzbinplain"), [], "a record restored after the field was deleted");
  assert.deepEqual(holding("zzgoneview"), [], "a saved view made before the delete");
  assert.deepEqual(holding("zzgonehistory"), [], "a lost edit of the deleted field");
  assert.deepEqual(holding("zzgonetype"), [], "old values of the dropped type");
  assert.deepEqual(holding("zzgonefield"), [], "old values of the dropped field");
  for (const word of ["zzstaytype", "zzstayfield", "zzstayother"]) assert.ok(holding(word).includes("space.db:sync_rows"), `${word} is still in the copy for devices`);
  assert.deepEqual(holding("zzgoneold"), [], "old values of the name renamed into");
  assert.ok(holding("zzmoved").includes("space.db:sync_rows"), "the value of the renamed field is kept");
  await call("records.restore", { type: "rt_moved", recordId: binned.id });
  // a rename does not reach a record in the Trash, so it comes back with its other value still under the earlier name
  const back = (await read("records.query", { type: "rt_moved", limit: 10 })).rows[0].fields;
  assert.equal(back.name, "binned");
  assert.equal(back.old, undefined, "the deleted value does not come back");
  const rows = async (type: string) => (await read("records.query", { type, limit: 10 })).rows.map((r) => r.fields);
  assert.equal((await rows("rt_again"))[0].note, "zzstaytype");
  const [one] = await rows("rt_stays");
  assert.equal(one.code, "zzstayfield");
  assert.equal(one.other, "zzstayother");
});
