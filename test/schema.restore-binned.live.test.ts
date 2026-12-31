// A field is dropped, a record goes to Trash, the field is brought back, the record is brought back. The value must reach a syncing device whole, and stay when an older Trash entry runs out.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bootHour } from "./support/member-hour.ts";
import type { Hour } from "./support/member-hour.ts";

let h: Hour;
before(async () => {
  h = await bootHour("restorebinned");
});
after(async () => {
  await h?.stop();
});

let n = 0;
type Reply = { record: { id: string; fields: Record<string, unknown> }; previewToken: string; items: Array<{ itemKey: string; destructive: boolean }> };
const call = (c: string, input: Record<string, unknown>): Promise<Reply> => h.owner.call(c, { idempotencyKey: `rb-${++n}`, ...input } as never) as Promise<Reply>;
const read = (c: string, input: Record<string, unknown>): Promise<Reply> => h.owner.call(c, input as never) as Promise<Reply>;
const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await h.d.hooks!.pump!();
};
async function apply(ops: unknown[]): Promise<void> {
  const diff = await read("schema.diff", { ops });
  await call("schema.apply", { ops, previewToken: diff.previewToken, confirm: diff.items.filter((i) => i.destructive).map((i) => i.itemKey) });
  await settle();
}
const makeType = (type: string): Promise<void> =>
  apply([{ op: "type.create", type, def: { title: "T", plural: "Ts", icon: "table", titleField: "name", fields: ["name", "note"].map((key) => ({ key, type: "text", title: key })) } }]);
const create = async (type: string, note: string): Promise<string> => {
  const id = (await read("records.create", { type, fields: { name: "a", note } })).record.id;
  await settle();
  return id;
};
/** Delete the field, bin the record, bring the field back. */
async function dropBinRestore(type: string, id: string): Promise<void> {
  await apply([{ op: "field.drop", type, field: "note" }]);
  await call("records.delete", { type, recordId: id });
  await settle();
  await call("schema.restore_field", { type, field: "note" });
  await settle();
}
async function bringBack(type: string, id: string): Promise<void> {
  await call("records.restore", { type, recordId: id });
  await settle();
}
const shown = async (type: string, id: string): Promise<unknown> => (await read("records.get", { type, recordId: id })).record.fields.note;
const space = <T>(f: (db: DatabaseSync) => T): T => {
  const db = new DatabaseSync(path.join(h.dir, "space.db"));
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    return f(db);
  } finally {
    db.close();
  }
};
test("a restored field's history names the person who restored it, never Vyre", async () => {
  await makeType("histcase");
  const id = await create("histcase", "kept words");
  await apply([{ op: "field.drop", type: "histcase", field: "note" }]);
  await call("schema.restore_field", { type: "histcase", field: "note" });
  await settle();
  const got = (await read("records.activity", { type: "histcase", recordId: id })) as unknown as { entries: { kind: string; field?: string; actor: string }[] };
  const note = got.entries.filter((e) => e.field === "note");
  assert.ok(note.length > 0, JSON.stringify(got.entries));
  assert.deepEqual(got.entries.filter((e) => !/usr_/.test(e.actor)), []);
});

/** The tables of the Space file that hold the text anywhere. */
const tablesHolding = (value: string): string[] =>
  space((db) =>
    (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).filter(({ name }) => {
      const cols = (db.prepare(`PRAGMA table_info("${name}")`).all() as Array<{ name: string }>).map((c) => c.name);
      if (!cols.length) return false;
      const where = cols.map((c) => `instr(CAST("${c}" AS BLOB), CAST('${value}' AS BLOB)) > 0`).join(" OR ");
      try {
        return Number((db.prepare(`SELECT count(*) AS n FROM "${name}" WHERE ${where}`).get() as { n: number }).n) > 0;
      } catch {
        return false;
      }
    }).map((r) => r.name),
  );

/** What a device that syncs from `cursor` ends up holding in the record's note. */
async function onDevice(type: string, id: string, cursor: number): Promise<{ v?: unknown; hlc?: unknown } | undefined> {
  const res = await read("sync.pull", { cursor, epoch: 0, limit: 5000, entities: [type] });
  let cell: { v?: unknown; hlc?: unknown } | undefined;
  const walk = (x: unknown): void => {
    if (!x || typeof x !== "object") return;
    const o = x as { id?: unknown; fields?: { note?: { v?: unknown; hlc?: unknown } }; op?: unknown };
    if (o.id === id && o.fields?.note !== undefined) cell = o.fields.note;
    for (const v of Object.values(x)) walk(v);
  };
  walk(res);
  return cell;
}

test("a value put back into a binned record reaches a device whole", async () => {
  await makeType("rb_dev");
  const id = await create("rb_dev", "zqRBdevice");
  const earlier = Number(space((db) => (db.prepare("SELECT max(seq) AS n FROM sync_changes").get() as { n: number }).n));
  await dropBinRestore("rb_dev", id);
  // while it is in Trash, a device is told nothing that would bring it back
  const during = await read("sync.pull", { cursor: earlier, epoch: 0, limit: 5000, entities: ["rb_dev"] });
  assert.ok(!JSON.stringify(during).includes("zqRBdevice"), "a binned record's value was sent to a device");
  assert.equal(space((db) => (db.prepare("SELECT deleted FROM sync_rows WHERE entity = 'rb_dev' AND id = ?").get(id) as { deleted: number }).deleted), 1);
  await bringBack("rb_dev", id);
  assert.equal(await shown("rb_dev", id), "zqRBdevice");
  for (const cursor of [0, earlier]) {
    const cell = await onDevice("rb_dev", id, cursor);
    assert.equal(cell?.v, "zqRBdevice", `from ${cursor}`);
    assert.equal(typeof cell?.hlc, "string", `no time on the value, from ${cursor}`);
  }
});

test("a value just put back is kept when an older entry in Trash runs out", async () => {
  await makeType("rb_old");
  const id = await create("rb_old", "zqRBkeep");
  await apply([{ op: "field.retype", type: "rb_old", field: "note", toType: "longtext" }]);
  await dropBinRestore("rb_old", id);
  const aged = space((db) => db.prepare("UPDATE sc_trash SET expires_at = 1 WHERE type = 'rb_old' AND json_extract(payload, '$.kind') = 'retype'").run().changes);
  assert.equal(Number(aged), 1);
  await h.d.hooks!.runPeriodic("schema.trash_purge");
  await settle();
  await bringBack("rb_old", id);
  assert.equal(await shown("rb_old", id), "zqRBkeep");
});

test("a value put back and then deleted for good leaves the Space file", async () => {
  await makeType("rb_gone");
  const id = await create("rb_gone", "zqRBgone");
  await dropBinRestore("rb_gone", id);
  await apply([{ op: "field.drop", type: "rb_gone", field: "note" }]);
  space((db) => db.prepare("UPDATE sc_trash SET expires_at = 1 WHERE type = 'rb_gone'").run());
  await h.d.hooks!.runPeriodic("schema.trash_purge");
  await settle();
  assert.deepEqual(tablesHolding("zqRBgone"), []);
});

test("a value put back and then sealed leaves the Space file in the open", async () => {
  await makeType("rb_lock");
  const id = await create("rb_lock", "zqRBlock");
  await dropBinRestore("rb_lock", id);
  await bringBack("rb_lock", id);
  await apply([{ op: "field.retype", type: "rb_lock", field: "note", toType: "sealed" }]);
  assert.deepEqual(tablesHolding("zqRBlock"), []);
});

test("a record taken out of Trash and then sealed leaves the Space file in the open", async () => {
  await makeType("rb_plain");
  const id = await create("rb_plain", "zqRBplain");
  await call("records.delete", { type: "rb_plain", recordId: id });
  await settle();
  await call("records.restore", { type: "rb_plain", recordId: id });
  await settle();
  await apply([{ op: "field.retype", type: "rb_plain", field: "note", toType: "sealed" }]);
  assert.deepEqual(tablesHolding("zqRBplain"), []);
});

test("a sealed device copy is not given the value in the open", async () => {
  await makeType("rb_seal");
  const id = await create("rb_seal", "zqRBseal");
  await apply([{ op: "field.drop", type: "rb_seal", field: "note" }]);
  await call("records.delete", { type: "rb_seal", recordId: id });
  await settle();
  space((db) => db.prepare("UPDATE sync_rows SET enc = 1, fields = '{}' WHERE entity = 'rb_seal' AND id = ?").run(id));
  await call("schema.restore_field", { type: "rb_seal", field: "note" });
  await settle();
  assert.equal(space((db) => (db.prepare("SELECT fields FROM sync_rows WHERE entity = 'rb_seal' AND id = ?").get(id) as { fields: string }).fields), "{}");
});

const shownFields = async (type: string, id: string): Promise<Record<string, unknown>> => (await read("records.get", { type, recordId: id })).record.fields;
const addOther = (type: string, field: string) => apply([{ op: "field.add", type, field, def: { type: "text", title: field } }]);

test("sealing a field after another one was purged leaves its value nowhere", async () => {
  await makeType("rb_after");
  await addOther("rb_after", "other");
  const id = (await read("records.create", { type: "rb_after", fields: { name: "x", note: "zqRBafter", other: "zqRBother" } })).record.id;
  await settle();
  await apply([{ op: "field.drop", type: "rb_after", field: "other" }]);
  space((db) => db.prepare("UPDATE sc_trash SET expires_at = 1 WHERE type = \x27rb_after\x27").run());
  await h.d.hooks!.runPeriodic("schema.trash_purge");
  await settle();
  await apply([{ op: "field.retype", type: "rb_after", field: "note", toType: "sealed" }]);
  assert.deepEqual(tablesHolding("zqRBafter"), []);
  assert.deepEqual(tablesHolding("zqRBother"), []);
  assert.equal((await shownFields("rb_after", id))["name"], "x");
});

test("sealing a renamed field takes the value from under its first name, and leaves a new field of that name alone", async () => {
  await makeType("rb_named");
  const id = await create("rb_named", "zqRBfirst");
  await apply([{ op: "field.rename", type: "rb_named", field: "note", newKey: "memo" }]);
  await settle();
  await addOther("rb_named", "note");
  await read("records.update", { type: "rb_named", recordId: id, patch: { note: "zqRBsecond" } });
  await settle();
  await apply([{ op: "field.retype", type: "rb_named", field: "memo", toType: "sealed" }]);
  assert.deepEqual(tablesHolding("zqRBfirst"), []);
  assert.equal((await shownFields("rb_named", id))["note"], "zqRBsecond");
});

test("sealing a renamed field takes the value from under its first name", async () => {
  await makeType("rb_moved");
  await create("rb_moved", "zqRBmoved");
  await apply([{ op: "field.rename", type: "rb_moved", field: "note", newKey: "memo" }]);
  await settle();
  await apply([{ op: "field.retype", type: "rb_moved", field: "memo", toType: "sealed" }]);
  assert.deepEqual(tablesHolding("zqRBmoved"), []);
});

test("the copy written for devices is seen by no more people than before, and keeps its label", async () => {
  await makeType("rb_who");
  const id = await create("rb_who", "zqRBwho");
  await apply([{ op: "field.drop", type: "rb_who", field: "note" }]);
  await call("records.delete", { type: "rb_who", recordId: id });
  await settle();
  space((db) => db.prepare("UPDATE sync_rows SET vis = \x27owner\x27, label = 2 WHERE entity = \x27rb_who\x27 AND id = ?").run(id));
  await call("schema.restore_field", { type: "rb_who", field: "note" });
  await settle();
  const last = space((db) => db.prepare("SELECT vis, label FROM events WHERE type = \x27sync.row\x27 ORDER BY seq DESC LIMIT 1").get() as { vis: string; label: number });
  assert.deepEqual({ ...last }, { vis: "owner", label: 2 });
});

test("a value put back into a binned record leaves the Space file when the field is deleted and its name used again", async () => {
  await makeType("rb_reuse");
  const id = await create("rb_reuse", "zqRBreused");
  await dropBinRestore("rb_reuse", id);
  await apply([{ op: "field.drop", type: "rb_reuse", field: "note" }]);
  await addOther("rb_reuse", "note");
  space((db) => db.prepare("UPDATE sc_trash SET expires_at = 1 WHERE type = \x27rb_reuse\x27").run());
  await h.d.hooks!.runPeriodic("schema.trash_purge");
  await settle();
  assert.deepEqual(tablesHolding("zqRBreused"), []);
});

test("a clean-up that the database refuses keeps the Trash entry and finishes later", async () => {
  await makeType("rb_busy");
  await create("rb_busy", "zqRBbusy");
  await apply([{ op: "field.drop", type: "rb_busy", field: "note" }]);
  space((db) => {
    db.prepare("INSERT INTO records_field_history (type, id, field, value, hlc, actor, seq, reason) VALUES (\x27rb_busy\x27, \x27x\x27, \x27note\x27, \x27zqRBlost\x27, \x27000000000001\x27, \x27x\x27, 1, \x27x\x27)").run();
    db.exec("CREATE TRIGGER zz_refuse BEFORE DELETE ON records_field_history BEGIN SELECT RAISE(ABORT, \x27database is locked\x27); END");
    db.prepare("UPDATE sc_trash SET expires_at = 1 WHERE type = \x27rb_busy\x27").run();
  });
  const entries = (): number => space((db) => Number((db.prepare("SELECT count(*) AS n FROM sc_trash WHERE type = \x27rb_busy\x27").get() as { n: number }).n));
  await assert.rejects(h.d.hooks!.runPeriodic("schema.trash_purge"));
  assert.equal(entries(), 1, "the entry went although its history could not be cleaned");
  space((db) => db.exec("DROP TRIGGER zz_refuse"));
  await h.d.hooks!.runPeriodic("schema.trash_purge");
  await settle();
  assert.equal(entries(), 0);
  assert.deepEqual(tablesHolding("zqRBlost"), []);
});

const rename = (type: string, field: string, newKey: string): Promise<void> => apply([{ op: "field.rename", type, field, newKey }]);
const seal = (type: string, field: string): Promise<void> => apply([{ op: "field.retype", type, field, toType: "sealed" }]);

test("sealing a renamed field takes the copy kept under its first name, so it cannot be brought back", async () => {
  await makeType("rb_first");
  await create("rb_first", "zqRBfirst");
  await apply([{ op: "field.retype", type: "rb_first", field: "note", toType: "longtext" }]);
  await rename("rb_first", "note", "memo");
  await seal("rb_first", "memo");
  assert.deepEqual(tablesHolding("zqRBfirst"), []);
});

test("sealing keeps the Trash copy of an older field that had the same first name", async () => {
  await makeType("rb_older");
  await create("rb_older", "zqRBolder");
  await apply([{ op: "field.drop", type: "rb_older", field: "note" }]);
  await addOther("rb_older", "note");
  await rename("rb_older", "note", "memo");
  await seal("rb_older", "memo");
  assert.equal(space((db) => Number((db.prepare("SELECT count(*) AS n FROM sc_trash WHERE type = \x27rb_older\x27 AND field = \x27note\x27").get() as { n: number }).n)), 1);
});

test("a record in Trash while its field was renamed keeps the value, sealed, after sealing", async () => {
  await makeType("rb_away");
  const id = await create("rb_away", "zqRBaway");
  await call("records.delete", { type: "rb_away", recordId: id });
  await settle();
  await rename("rb_away", "note", "memo");
  await rename("rb_away", "memo", "remark");
  await seal("rb_away", "remark");
  assert.deepEqual(tablesHolding("zqRBaway"), []);
  await bringBack("rb_away", id);
  const value = (await read("records.get", { type: "rb_away", recordId: id })).record.fields["remark"] as { present?: boolean } | undefined;
  assert.equal(value?.present, true);
});

test("a Trash entry that cannot be cleaned does not hold up the ones behind it", async () => {
  await makeType("rb_stuck");
  await makeType("rb_next");
  for (const type of ["rb_stuck", "rb_next"]) {
    await create(type, `zqRB${type}`);
    await apply([{ op: "field.drop", type, field: "note" }]);
  }
  space((db) => {
    db.prepare("INSERT INTO records_field_history (type, id, field, value, hlc, actor, seq, reason) VALUES (\x27rb_stuck\x27, \x27x\x27, \x27note\x27, \x27x\x27, \x27000000000001\x27, \x27x\x27, 1, \x27x\x27)").run();
    db.exec("CREATE TRIGGER zz_stuck BEFORE DELETE ON records_field_history WHEN old.type = \x27rb_stuck\x27 BEGIN SELECT RAISE(ABORT, \x27database is locked\x27); END");
    db.prepare("UPDATE sc_trash SET expires_at = 1 WHERE type IN (\x27rb_stuck\x27, \x27rb_next\x27)").run();
  });
  await assert.rejects(h.d.hooks!.runPeriodic("schema.trash_purge"));
  space((db) => db.exec("DROP TRIGGER zz_stuck"));
  const left = space((db) => (db.prepare("SELECT type FROM sc_trash WHERE type IN (\x27rb_stuck\x27, \x27rb_next\x27)").all() as Array<{ type: string }>).map((r) => r.type));
  assert.deepEqual(left, ["rb_stuck"]);
});

test("a rename and a sealing in one change reach a record in Trash too", async () => {
  await makeType("rb_once");
  const id = await create("rb_once", "zqRBonce");
  await call("records.delete", { type: "rb_once", recordId: id });
  await settle();
  await apply([{ op: "field.rename", type: "rb_once", field: "note", newKey: "memo" }, { op: "field.retype", type: "rb_once", field: "memo", toType: "sealed" }]);
  assert.deepEqual(tablesHolding("zqRBonce"), []);
  await bringBack("rb_once", id);
  const value = (await read("records.get", { type: "rb_once", recordId: id })).record.fields["memo"] as { present?: boolean } | undefined;
  assert.equal(value?.present, true);
});

const gone = (type: string, field: string): Promise<void> => apply([{ op: "field.drop", type, field }]);
const fieldOf = async (type: string, id: string, field: string): Promise<unknown> => (await read("records.get", { type, recordId: id })).record.fields[field];
const bin = async (type: string, id: string): Promise<void> => {
  await call("records.delete", { type, recordId: id });
  await settle();
};
const entriesOf = (type: string): number => space((db) => Number((db.prepare("SELECT count(*) AS n FROM sc_trash WHERE type = ?").get(type) as { n: number }).n));

test("sealing takes the old text out of the copy for devices when a new field has the first name", async () => {
  await makeType("rb_tablet");
  const id = await create("rb_tablet", "zqRBtablet");
  await bin("rb_tablet", id);
  await rename("rb_tablet", "note", "memo");
  await addOther("rb_tablet", "note");
  await seal("rb_tablet", "memo");
  assert.deepEqual(tablesHolding("zqRBtablet"), []);
});

test("sealing keeps the Trash copy of a field deleted in the same change that added this one", async () => {
  await makeType("rb_swap");
  await create("rb_swap", "zqRBswap");
  await apply([{ op: "field.drop", type: "rb_swap", field: "note" }, { op: "field.add", type: "rb_swap", field: "note", def: { type: "text", title: "note" } }]);
  await rename("rb_swap", "note", "memo");
  await seal("rb_swap", "memo");
  assert.equal(entriesOf("rb_swap"), 1);
});

test("sealing keeps the Trash copy of a newer field with the same name", async () => {
  await makeType("rb_newer");
  await create("rb_newer", "zqRBnewer");
  await rename("rb_newer", "note", "memo");
  await addOther("rb_newer", "note");
  await gone("rb_newer", "note");
  await seal("rb_newer", "memo");
  assert.equal(entriesOf("rb_newer"), 1);
});

test("sealing does not take an older field's value from a binned record into the renamed field", async () => {
  await makeType("rb_before");
  const id = await create("rb_before", "zqRBbefore");
  await bin("rb_before", id);
  await rename("rb_before", "note", "other");
  await addOther("rb_before", "note");
  await rename("rb_before", "note", "memo");
  await seal("rb_before", "memo");
  await bringBack("rb_before", id);
  assert.equal(await fieldOf("rb_before", id, "memo"), undefined);
});

test("sealing does not take the value a newer field holds in a binned record", async () => {
  await makeType("rb_later");
  await create("rb_later", "zqRBfirstone");
  await rename("rb_later", "note", "memo");
  await addOther("rb_later", "note");
  const id = await create("rb_later", "zqRBsecond");
  await bin("rb_later", id);
  await seal("rb_later", "memo");
  await bringBack("rb_later", id);
  assert.equal(await shown("rb_later", id), "zqRBsecond");
});

test("sealing removes the open Trash copy left when a field took the name and changed its kind in one change", async () => {
  await makeType("rb_kind");
  const id = await create("rb_kind", "x");
  await gone("rb_kind", "note");
  await addOther("rb_kind", "extra");
  await read("records.update", { type: "rb_kind", recordId: id, patch: { extra: "zqRBkind" } });
  await settle();
  await apply([{ op: "field.rename", type: "rb_kind", field: "extra", newKey: "note" }, { op: "field.retype", type: "rb_kind", field: "note", toType: "longtext" }]);
  await rename("rb_kind", "note", "memo");
  await seal("rb_kind", "memo");
  assert.deepEqual(tablesHolding("zqRBkind"), []);
});
