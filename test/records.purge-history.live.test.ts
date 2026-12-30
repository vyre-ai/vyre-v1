// After a deleted field is purged, a record's history keeps everything but the deleted value.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
type Entry = { field?: string };
type Out = { record: { id?: string; fields: Record<string, unknown> }; id: string; previewToken: string; items: { destructive?: boolean; itemKey: string }[]; entries: Entry[]; versions: unknown[] };
import { bootHour } from "./support/member-hour.ts";

test("the purge of a field keeps the rest of each record's history", async (t) => {
  const h = await bootHour("purge-history");
  t.after(() => h.stop());
  let n = 0;
  const call = (c: string, input: Record<string, unknown>): Promise<Out> => h.owner.call(c, { idempotencyKey: `h-${++n}`, ...input } as never) as Promise<Out>;
  const read = (c: string, input: Record<string, unknown>): Promise<Out> => h.owner.call(c, input as never) as Promise<Out>;
  const settle = async () => { for (let i = 0; i < 4; i++) await h.d.hooks?.pump?.(); };
  const f = (key: string) => ({ key, type: "text", title: key });
  await call("schema.apply", { ops: [{ op: "type.create", type: "rt_h", def: { title: "H", plural: "Hs", icon: "table", titleField: "name", fields: ["name", "gone", "gone2", "kept"].map(f) } }] });
  const made = await call("records.create", { type: "rt_h", fields: { name: "a", gone: "zzgone1", gone2: "zzsecond", kept: "k1" } });
  const id = made.record?.id ?? made.id;
  await call("records.update", { type: "rt_h", recordId: id, patch: { kept: "k2", gone: "zzgone2" } });
  await settle();

  const of = (c: string) => read(c, { type: "rt_h", recordId: id });
  const op = { op: "field.drop", type: "rt_h", field: "gone" };
  const diff = await read("schema.diff", { ops: [op] });
  await call("schema.apply", { ops: [op], previewToken: diff.previewToken, confirm: diff.items.filter((i) => i.destructive).map((i) => i.itemKey) });
  await settle();
  // taken after the drop (itself a version) and before the purge
  const before = { activity: (await of("records.activity")).entries, versions: (await of("records.versions")).versions };
  assert.equal(before.versions.length, 3);
  const space = new DatabaseSync(path.join(h.dir, "space.db"));
  space.exec("PRAGMA busy_timeout = 5000; UPDATE sc_trash SET expires_at = 1");
  // history that not everyone may see: what is written again must be no wider
  space.exec("UPDATE events SET event = json_set(event, '$.vis', 'owner', '$.label', 2) WHERE type IN ('record.created', 'record.updated') AND entity = 'rt_h'");
  const firsts = new Set(space.prepare("SELECT seq FROM events WHERE type IN ('record.created', 'record.updated') AND entity = 'rt_h'").all().map((r) => r.seq as number));
  space.close();
  await h.d.hooks!.runPeriodic("schema.trash_purge");
  await settle();

  for (const file of ["events.db", "space.db"]) {
    const d = new DatabaseSync(path.join(h.dir, file));
    d.exec("PRAGMA busy_timeout = 5000");
    const held = d.prepare("SELECT * FROM events").all().filter((r) => Object.values(r as object).some((v) => (v instanceof Uint8Array ? Buffer.from(v).toString() : String(v)).includes("zzgone")));
    d.close();
    assert.equal(held.length, 0, `${file} holds no deleted value`);
  }
  // erasing a person finds log entries by who wrote them, so a rewritten entry must still name its writer
  const log = new DatabaseSync(path.join(h.dir, "space.db"));
  log.exec("PRAGMA busy_timeout = 5000");
  const rows = log.prepare("SELECT * FROM events").all() as unknown as { seq: number; type: string; actor: string; payload: Uint8Array | string }[];
  log.close();
  const copies = rows.filter((r) => r.type === "record.redacted");
  assert.ok(copies.length > 0, "the history was written again");
  for (const c of copies) {
    const of = (JSON.parse(Buffer.from(c.payload as Uint8Array).toString()) as { of: number }).of;
    assert.equal(c.actor, rows.find((r) => r.seq === of)?.actor, `the copy of entry ${of} names the same writer`);
  }
  // what a device starting from zero is given
  const index = new DatabaseSync(path.join(h.dir, "space.db"));
  index.exec("PRAGMA busy_timeout = 5000");
  const row = index.prepare("SELECT fields FROM sync_rows WHERE id = ? AND deleted = 0").get(id) as { fields: string } | undefined;
  index.close();
  const cells = JSON.parse(row?.fields ?? "{}") as Record<string, { v: unknown }>;
  assert.equal(cells["kept"]?.v, "k2", "a new device gets the record with its kept values");
  assert.ok(!("gone" in cells), "and without the deleted field");
  const activity = (await of("records.activity")).entries;
  assert.deepEqual(activity, before.activity.filter((e) => e.field !== "gone"), "what happened, without the deleted field");
  assert.deepEqual((await of("records.versions")).versions, before.versions, "the same versions, with their times and authors");
  // a second deleted field: the copies are written again from copies
  const op2 = { op: "field.drop", type: "rt_h", field: "gone2" };
  const diff2 = await read("schema.diff", { ops: [op2] });
  await call("schema.apply", { ops: [op2], previewToken: diff2.previewToken, confirm: diff2.items.filter((i) => i.destructive).map((i) => i.itemKey) });
  await settle();
  const again = new DatabaseSync(path.join(h.dir, "space.db"));
  again.exec("PRAGMA busy_timeout = 5000; UPDATE sc_trash SET expires_at = 1");
  const written = new Set(again.prepare("SELECT seq FROM events WHERE type IN ('record.created', 'record.updated') AND entity = 'rt_h'").all().map((r) => r.seq as number));
  await h.d.hooks!.runPeriodic("schema.trash_purge");
  await settle();
  const second = again.prepare("SELECT event, payload FROM events WHERE type = 'record.redacted' AND entity = 'rt_h'").all() as unknown as { event: string; payload: Uint8Array }[];
  again.close();
  // an entry the second clean-up emptied keeps its row and nothing else
  const held = second.filter((c) => (JSON.parse(Buffer.from(c.payload).toString() || "{}") as { id?: string }).id !== undefined);
  assert.ok(held.length > 0);
  let older = 0;
  for (const c of held) {
    const e = JSON.parse(c.event) as { vis: string; label?: number };
    const p = JSON.parse(Buffer.from(c.payload).toString()) as { of: number };
    assert.ok(firsts.has(p.of) || written.has(p.of), `the copy still names the first entry, not ${p.of}`);
    assert.ok(!Buffer.from(c.payload).toString().includes("zzsecond"));
    if (!firsts.has(p.of)) continue;
    older++;
    assert.deepEqual([e.vis, e.label], ["owner", 2], "seen by no more people than the entry it replaces");
  }
  assert.ok(older > 0, "copies of copies were written");

  await call("records.restore_version", { type: "rt_h", recordId: id, versionId: "ver_1" });
  assert.equal((await read("records.get", { type: "rt_h", recordId: id })).record.fields.kept, "k1", "an earlier value can be brought back");
});
