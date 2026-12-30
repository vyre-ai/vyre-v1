// A deleted value does not come back: when the field is deleted and made again in one change, and when it had another name before it was deleted.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bootHour } from "./support/member-hour.ts";

interface Out { rows: { id: string; fields: Record<string, unknown> }[]; items: { destructive?: boolean; itemKey: string }[]; previewToken: string }

const def = (fields: string[]) => ({
  title: "T", plural: "Ts", icon: "table", titleField: "name",
  fields: ["name", ...fields].map((key) => ({ key, type: "text", title: key })),
});

/** Every database file under `dir`, read whole. */
function spaceBytes(dir: string): Buffer[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? spaceBytes(p) : /\.db(-wal|-shm)?$/.test(e.name) ? [fs.readFileSync(p)] : [];
  });
}
const inFiles = (dir: string, values: string[]): string[] => {
  const bytes = spaceBytes(dir);
  return values.filter((v) => bytes.some((b) => b.includes(v)));
};

/** A company of its own, and the ways these tests change it. */
async function company(t: TestContext, name: string) {
  const h = await bootHour(name);
  t.after(() => h.stop());
  let n = 0;
  const call = (c: string, input: Record<string, unknown>) => h.owner.call(c, { idempotencyKey: `p-${++n}`, ...input } as never) as Promise<Out>;
  const read = (c: string, input: Record<string, unknown>) => h.owner.call(c, input as never) as Promise<Out>;
  const apply = async (...ops: unknown[]) => {
    const diff = await read("schema.diff", { ops });
    await call("schema.apply", { ops, previewToken: diff.previewToken, confirm: diff.items.filter((i) => i.destructive).map((i) => i.itemKey) });
  };
  const upsert = (type: string, row: Record<string, unknown>) => call("records.bulk_upsert", { type, match: ["name"], rows: [row], runAutomations: false });
  const rows = async (type: string) => (await read("records.query", { type, limit: 10 })).rows;
  const settle = async () => { for (let i = 0; i < 4; i++) await h.d.hooks?.pump?.(); };
  const add = (type: string, field: string) => ({ op: "field.add", type, field, def: { type: "text", title: field } });
  const binned = async (type: string) => {
    const id = (await rows(type)).find((r) => r.fields.name === "binned")!.id;
    await call("records.delete", { type, recordId: id });
    return id;
  };
  return { h, call, read, apply, upsert, rows, settle, add, binned };
}

test("a deleted value stays gone when its name is made again in the same change, and when the field was renamed first", async (t) => {
  const { h, call, apply, upsert, rows, settle, add, binned } = await company(t, "purge-renamed");

  // deleted and made again in one change
  await apply({ op: "type.create", type: "pr_again", def: def(["note"]) });
  await upsert("pr_again", { name: "binned", note: "zzgoneagain" });
  // another field takes the name in the same change
  await apply({ op: "type.create", type: "pr_into", def: def(["note", "other"]) });
  await upsert("pr_into", { name: "binned", note: "zzgoneinto", other: "zzstayinto" });
  // renamed, then deleted: the record stays where it is
  await apply({ op: "type.create", type: "pr_live", def: def(["note"]) });
  await upsert("pr_live", { name: "one", note: "zzgonelive" });
  // renamed, then deleted: the record sits in the Trash, and the first name is used again
  await apply({ op: "type.create", type: "pr_binned", def: def(["note"]) });
  await upsert("pr_binned", { name: "binned", note: "zzgonebinned" });
  // the first name is used again before the delete: what is written there since stays
  await apply({ op: "type.create", type: "pr_reused", def: def(["note"]) });
  await upsert("pr_reused", { name: "one", note: "zzgonefirst" });
  // the record comes back from the Trash after some other change, and only then is the name used again
  await apply({ op: "type.create", type: "pr_late", def: def(["note"]) });
  await upsert("pr_late", { name: "binned", note: "zzgonelate" });
  // deleted, brought back, renamed and deleted again: the delete that was undone does not end the history of names
  await apply({ op: "type.create", type: "pr_undone", def: def(["body"]) });
  await upsert("pr_undone", { name: "binned", body: "zzgoneundone" });
  await settle();

  const undone = await binned("pr_undone");
  await apply({ op: "field.rename", type: "pr_undone", field: "body", newKey: "note" });
  await apply({ op: "field.drop", type: "pr_undone", field: "note" });
  await call("schema.restore_field", { type: "pr_undone", field: "note" });
  await apply({ op: "field.rename", type: "pr_undone", field: "note", newKey: "memo" });
  await apply({ op: "field.drop", type: "pr_undone", field: "memo" });
  const late = await binned("pr_late");
  await apply({ op: "field.drop", type: "pr_late", field: "note" });
  await apply(add("pr_late", "other"));
  await call("records.restore", { type: "pr_late", recordId: late });
  await apply(add("pr_late", "note"));
  const again = await binned("pr_again"), into = await binned("pr_into"), trashed = await binned("pr_binned");
  await apply({ op: "field.drop", type: "pr_again", field: "note" }, add("pr_again", "note"));
  await apply({ op: "field.drop", type: "pr_into", field: "note" }, { op: "field.rename", type: "pr_into", field: "other", newKey: "note" });
  // what is typed into the new field is not the deleted value, also when the fields change again before the clean-up
  await upsert("pr_again", { name: "fresh", note: "zzfreshfirst" });
  await upsert("pr_again", { name: "fresh", note: "zzfreshnow" });
  await settle();
  await apply(add("pr_again", "later"));
  for (const type of ["pr_live", "pr_binned", "pr_reused"]) await apply({ op: "field.rename", type, field: "note", newKey: "memo" });
  await apply(add("pr_reused", "note"));
  await upsert("pr_reused", { name: "one", note: "zzstayreused" });
  for (const type of ["pr_live", "pr_binned", "pr_reused"]) await apply({ op: "field.drop", type, field: "memo" });
  await settle();

  const space = new DatabaseSync(path.join(h.dir, "space.db"));
  space.exec("PRAGMA busy_timeout = 5000");
  assert.equal(space.prepare("UPDATE sc_trash SET expires_at = 1").run().changes, 7);
  // what an earlier version left behind for a field that was brought back
  space.prepare("INSERT INTO sc_trash (change_id, type, field, dropped_at, expires_at, rows, payload, restored_at) SELECT change_id, type, field, dropped_at, expires_at, rows, ?, 1 FROM sc_trash LIMIT 1").run(JSON.stringify({ kind: "drop", values: { x: "zzgonekept" } }));
  space.close();
  for (let i = 0; i < 3; i++) await h.d.hooks!.runPeriodic("schema.trash_purge");
  await settle();
  await apply(add("pr_binned", "note"));
  await apply(add("pr_undone", "body"));
  await call("records.restore", { type: "pr_undone", recordId: undone });
  await call("records.restore", { type: "pr_again", recordId: again });
  await call("records.restore", { type: "pr_into", recordId: into });
  await call("records.restore", { type: "pr_binned", recordId: trashed });
  await settle();

  const shown = async (type: string) => JSON.stringify(await rows(type));
  assert.equal((await rows("pr_again")).find((r) => r.fields.name === "fresh")?.fields.note, "zzfreshnow", "what was typed into the new field stays");
  for (const type of ["pr_again", "pr_binned", "pr_late", "pr_undone"]) assert.ok(!(await shown(type)).includes("zzgone"), `${type}: ${await shown(type)}`);
  assert.equal((await rows("pr_into"))[0]!.fields.note, undefined, "the restored record does not get the deleted value under the field that took the name");
  assert.equal((await rows("pr_reused"))[0]!.fields.note, "zzstayreused", "what was written under the name since stays");

  const left = inFiles(h.dir, ["zzgoneagain", "zzgoneinto", "zzgonelive", "zzgonebinned", "zzgonefirst", "zzgonelate", "zzgoneundone", "zzgonekept"]);
  assert.deepEqual(left, [], "deleted values still in the Space's files");
  const stay = ["zzstayinto", "zzstayreused", "zzfreshfirst", "zzfreshnow"];
  assert.deepEqual(inFiles(h.dir, stay), stay);
});

test("a name that is used again starts empty, living values stay, and a deleted table loses its earlier field names too", async (t) => {
  const { h, call, apply, upsert, rows, settle, add, binned } = await company(t, "purge-names");
  const create = (type: string, field: string) => apply({ op: "type.create", type, def: def([field]) });
  const back = async (type: string, id: string) => {
    await call("records.restore", { type, recordId: id });
    await settle();
    return JSON.stringify((await rows(type)).find((r) => r.id === id)!.fields);
  };

  // given up and taken again in one change
  await create("pn_same", "note");
  await upsert("pn_same", { name: "binned", note: "zzoldsame" });
  const same = await binned("pn_same");
  await apply({ op: "field.drop", type: "pn_same", field: "note" }, add("pn_same", "note"));
  assert.ok(!(await back("pn_same", same)).includes("zzold"), "the new field of one change starts empty");

  // the name is the earlier one of a field deleted since
  await create("pn_former", "body");
  await upsert("pn_former", { name: "binned", body: "zzoldformer" });
  const former = await binned("pn_former");
  await apply({ op: "field.rename", type: "pn_former", field: "body", newKey: "note" });
  await apply({ op: "field.drop", type: "pn_former", field: "note" });
  await apply(add("pn_former", "body"));
  assert.ok(!(await back("pn_former", former)).includes("zzold"), "a field under an earlier name starts empty");

  // renamed away while a new field takes the name: what living records hold moves on untouched
  await create("pn_live", "note");
  await apply({ op: "field.drop", type: "pn_live", field: "note" });
  await apply(add("pn_live", "note"));
  await upsert("pn_live", { name: "one", note: "zzstaylive" });
  await apply({ op: "field.rename", type: "pn_live", field: "note", newKey: "memo" }, add("pn_live", "note"));
  await settle();
  assert.equal((await rows("pn_live"))[0]!.fields.memo, "zzstaylive");

  // renamed into a name a deleted field had: what living records hold arrives under it
  await create("pn_into", "note");
  await apply(add("pn_into", "body"));
  await apply({ op: "field.drop", type: "pn_into", field: "note" });
  await upsert("pn_into", { name: "one", body: "zzstaymoved" });
  await apply({ op: "field.rename", type: "pn_into", field: "body", newKey: "note" });
  await settle();
  assert.equal((await rows("pn_into"))[0]!.fields.note, "zzstaymoved", "a living value survives a rename into the name");

  // the table is deleted and made again before the clean-up: the earlier name of its field is cleaned as well
  await create("pn_type", "body");
  await upsert("pn_type", { name: "one", body: "zzgonetype" });
  await apply({ op: "field.rename", type: "pn_type", field: "body", newKey: "note" });
  await apply({ op: "type.drop", type: "pn_type" });
  await create("pn_type", "other");
  await settle();
  const space = new DatabaseSync(path.join(h.dir, "space.db"));
  space.exec("PRAGMA busy_timeout = 5000");
  space.prepare("UPDATE sc_trash SET expires_at = 1").run();
  space.close();
  for (let i = 0; i < 3; i++) await h.d.hooks!.runPeriodic("schema.trash_purge");
  await settle();
  assert.deepEqual(inFiles(h.dir, ["zzgonetype"]), [], "deleted values still in the Space file");
});

test("a field that is brought back keeps the values of records in the Trash, held or not", async (t) => {
  const { h, call, apply, upsert, rows, settle } = await company(t, "restore-trashed");
  for (const [type, hold] of [["rb_plain", false], ["rb_held", true]] as const) {
    await apply({ op: "type.create", type, def: def(["note"]) });
    await upsert(type, { name: "binned", note: "zzback" });
    await upsert(type, { name: "living", note: "zzliving" });
    await settle();
    await apply({ op: "field.drop", type, field: "note" });
    const id = (await rows(type)).find((r) => r.fields.name === "binned")!.id;
    await call("records.delete", { type, recordId: id });
    if (hold) await call("records.hold", { type, recordId: id, reason: "Court case" });
    const file = new DatabaseSync(path.join(h.dir, "space.db"));
    file.exec("PRAGMA busy_timeout = 5000");
    const dropped = file.prepare("SELECT dropped_at AS at FROM sc_trash WHERE type = ?").get(type)!.at as number;
    await call("schema.restore_field", { type, field: "note" });
    // the end of a kept copy takes nothing out of the records: a value put into one in the Trash is older than the restore
    file.prepare("INSERT INTO sc_trash (change_id, type, field, dropped_at, expires_at, rows, payload) VALUES ('c', ?, 'note', ?, 1, 0, ?)").run(type, dropped, JSON.stringify({ kind: "kept", def: { key: "note", type: "text", title: "note" }, values: {} }));
    file.close();
    await h.d.hooks!.runPeriodic("schema.trash_purge");
    await call("records.restore", { type, recordId: id });
    await settle();
    const shown = Object.fromEntries((await rows(type)).map((r) => [r.fields.name, r.fields.note]));
    assert.deepEqual(shown, { binned: "zzback", living: "zzliving" }, type);
  }

  // what an earlier version left behind: a value no record shows yet stays in the Trash for its 30 days, and leaves after
  await apply({ op: "type.create", type: "rb_old", def: def(["note"]) });
  await upsert("rb_old", { name: "one" });
  const one = (await rows("rb_old"))[0]!.id;
  const space = new DatabaseSync(path.join(h.dir, "space.db"));
  t.after(() => space.close());
  space.exec("PRAGMA busy_timeout = 5000");
  const left = JSON.stringify({ kind: "drop", def: { key: "note", type: "text", title: "note" }, values: { [one]: "zzonlycopy" } });
  space.prepare("INSERT INTO sc_trash (change_id, type, field, dropped_at, expires_at, rows, payload, restored_at) VALUES (\x27c\x27, \x27rb_old\x27, \x27note\x27, ?, ?, 1, ?, 1)").run(Date.now(), Date.now() + 86_400_000, left);
  const kept = () => space.prepare("SELECT count(*) AS n FROM sc_trash WHERE type = \x27rb_old\x27").get()!.n;
  await h.d.hooks!.runPeriodic("schema.trash_purge");
  assert.equal(kept(), 1, "the only copy is not thrown away early");
  await call("schema.restore_field", { type: "rb_old", field: "note" });
  await settle();
  assert.equal((await rows("rb_old"))[0]!.fields.note, "zzonlycopy", "and it can still be brought back");
  assert.equal(kept(), 0);

  // a kept entry never writes over what a record holds now, and leaves when its time is up, unless the record is held
  const keep = (expires: number) => space.prepare("INSERT INTO sc_trash (change_id, type, field, dropped_at, expires_at, rows, payload) VALUES ('c', 'rb_old', 'note', ?, ?, 1, ?)").run(Date.now(), expires, left.replace('"drop"', '"kept"').replace("zzonlycopy", "zzolder"));
  keep(Date.now() + 86_400_000);
  await call("schema.restore_field", { type: "rb_old", field: "note" });
  await settle();
  assert.equal((await rows("rb_old"))[0]!.fields.note, "zzonlycopy", "the newer value stays");
  keep(1);
  await call("records.hold", { type: "rb_old", recordId: one, reason: "Court case" });
  await h.d.hooks!.runPeriodic("schema.trash_purge");
  assert.equal(kept(), 1, "held: the copy stays");
  await call("records.release_hold", { type: "rb_old", recordId: one });
  await h.d.hooks!.runPeriodic("schema.trash_purge");
  assert.equal(kept(), 0, "its time is up");
  assert.equal((await rows("rb_old"))[0]!.fields.note, "zzonlycopy", "and the living value is left alone");

  // a kept entry never goes into another kind of field that took the name
  keep(Date.now() + 86_400_000);
  space.prepare("UPDATE sc_trash SET payload = ? WHERE type = 'rb_old'").run(JSON.stringify({ kind: "kept", def: { key: "note", type: "number", title: "note" }, values: { [one]: 7 } }));
  await assert.rejects(call("schema.restore_field", { type: "rb_old", field: "note" }), /different kind of field/);
  assert.equal(kept(), 1);
  space.exec("DELETE FROM sc_trash WHERE type = 'rb_old'");

  // a kept entry does not stop a later drop of the same field from being cleaned
  keep(Date.now() + 86_400_000);
  await apply({ op: "field.drop", type: "rb_old", field: "note" });
  space.prepare("UPDATE sc_trash SET expires_at = 1 WHERE type = 'rb_old' AND json_extract(payload, '$.kind') = 'drop'").run();
  for (let i = 0; i < 3; i++) await h.d.hooks!.runPeriodic("schema.trash_purge");
  await settle();
  assert.ok(!JSON.stringify(space.prepare("SELECT data FROM rt_rb_old").all()).includes("zzonlycopy"), "the expired drop is cleaned");
});
