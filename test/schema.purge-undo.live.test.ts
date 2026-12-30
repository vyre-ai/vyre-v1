// @tsx
// Undo of an automation run after a deleted field was cleaned away: the other fields the run changed still come back, and the deleted value does not.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { boot, call, connect, hostLog, seededDir, waitFor } from "./memory-live-kit.ts";

let n = 0;
test("after a deleted field is cleaned away, undoing a run puts back the other fields it changed", { timeout: 110_000 }, async () => {
  const dir = seededDir();
  const d = await boot(dir);
  try {
    await connect(d);
    const ok = async (cap: string, input: object): Promise<any> => { // standard-ok: answers of many calls, read loosely as a client would
      const r = await call(d, cap, { idempotencyKey: `pu-${++n}`, ...input });
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 500)}`);
      return r.data;
    };
    const settle = async () => { for (let i = 0; i < 4; i++) await d.hooks?.pump?.(); };
    const f = (key: string) => ({ key, type: "text", title: key });
    await ok("schema.apply", { ops: [{ op: "type.create", type: "rt_u", def: { title: "U", plural: "Us", icon: "table", titleField: "name", fields: ["name", "gone", "kept"].map(f) } }] });
    const make = async (name: string, fields: object) => {
      const made = await ok("records.create", { type: "rt_u", fields: { name, ...fields } });
      return (made.record?.id ?? made.id) as string;
    };
    const both = await make("both", { gone: "zzgone-old", kept: "kept-old" });
    const other = await make("other", { gone: "zzgone-other", kept: "other-old" });
    const step = (id: string, recordId: string, patch: object) => ({ id, key: "records.update", title: id, input: { type: "rt_u", recordId, patch } });
    const automationId = (await ok("automations.create", { name: "Change both", definition: { triggers: [{ key: "manual" }], nodes: [
      step("a", both, { gone: "zzgone-new", kept: "kept-new" }),
      step("b", other, { kept: "other-new" }),
      { id: "c", key: "records.create", title: "c", input: { type: "rt_u", fields: { name: "made", gone: "zzgone-made" } } },
    ] } })).automation.id;
    await ok("automations.set_enabled", { automationId, enabled: true });
    const runId = (await ok("automations.run", { automationId })).runId;
    await waitFor(async () => { await settle(); return ((await call(d, "runs.get", { runId })).data.run as { status: string }).status === "succeeded" ? true : null; }, 40_000, () => hostLog(d));

    const op = { op: "field.drop", type: "rt_u", field: "gone" };
    const diff = await ok("schema.diff", { ops: [op] });
    await ok("schema.apply", { ops: [op], previewToken: diff.previewToken, confirm: diff.items.filter((i: { destructive?: boolean }) => i.destructive).map((i: { itemKey: string }) => i.itemKey) });
    await settle();
    const space = new DatabaseSync(path.join(dir, "space.db"));
    space.exec("PRAGMA busy_timeout = 5000; UPDATE sc_trash SET expires_at = 1");
    space.close();
    await d.hooks!.runPeriodic("schema.trash_purge");
    await settle();

    const done = await ok("runs.undo", { runId });
    await settle();
    // the one line left over is the access entry a new record brings with it, which has no undo of its own
    assert.deepEqual([done.undone.length, done.skipped.map((s: { summary: string }) => s.summary)], [3, ["resource.created has no undo"]], JSON.stringify(done));
    const read = async (recordId: string) => (await ok("records.get", { type: "rt_u", recordId })).record.fields;
    assert.equal((await read(both)).kept, "kept-old", JSON.stringify(done));
    assert.equal((await read(other)).kept, "other-old", JSON.stringify(done));
    assert.equal(JSON.stringify([done, await ok("events.list", { runId })]).includes("zzgone"), false, "no deleted value comes back");
  } finally {
    await d.stop();
  }
});

test("a value deleted under a name that was used again is still cleaned away after another field was cleaned first", { timeout: 110_000 }, async () => {
  const dir = seededDir();
  const d = await boot(dir);
  try {
    await connect(d);
    const ok = async (cap: string, input: object): Promise<any> => { // standard-ok: answers of many calls, read loosely as a client would
      const r = await call(d, cap, { idempotencyKey: `pr-${++n}`, ...input });
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 500)}`);
      return r.data;
    };
    const settle = async () => { for (let i = 0; i < 4; i++) await d.hooks?.pump?.(); };
    const f = (key: string) => ({ key, type: "text", title: key });
    const apply = async (op: object) => {
      const diff = await ok("schema.diff", { ops: [op] });
      await ok("schema.apply", { ops: [op], previewToken: diff.previewToken, confirm: diff.items.filter((i: { destructive?: boolean }) => i.destructive).map((i: { itemKey: string }) => i.itemKey) });
      await settle();
    };
    const purgeOnly = async (field: string) => {
      const space = new DatabaseSync(path.join(dir, "space.db"));
      space.exec("PRAGMA busy_timeout = 5000");
      space.prepare("UPDATE sc_trash SET expires_at = 1 WHERE field = ?").run(field);
      space.close();
      await d.hooks!.runPeriodic("schema.trash_purge");
      await settle();
    };
    await ok("schema.apply", { ops: [{ op: "type.create", type: "rt_r", def: { title: "R", plural: "Rs", icon: "table", titleField: "name", fields: ["name", "gone", "other"].map(f) } }] });
    const made = await ok("records.create", { type: "rt_r", fields: { name: "one", gone: "zzgone-old", other: "zzother-old" } });
    const recordId = (made.record?.id ?? made.id) as string;
    const automationId = (await ok("automations.create", { name: "Change one", definition: { triggers: [{ key: "manual" }], nodes: [
      { id: "a", key: "records.update", title: "a", input: { type: "rt_r", recordId, patch: { gone: "zzgone-new", other: "zzother-new" } } },
    ] } })).automation.id;
    await ok("automations.set_enabled", { automationId, enabled: true });
    const runId = (await ok("automations.run", { automationId })).runId;
    await waitFor(async () => { await settle(); return ((await call(d, "runs.get", { runId })).data.run as { status: string }).status === "succeeded" ? true : null; }, 40_000, () => hostLog(d));

    await apply({ op: "field.drop", type: "rt_r", field: "gone" });
    await apply({ op: "field.add", type: "rt_r", field: "gone", def: { type: "text", title: "gone" } });
    await apply({ op: "field.drop", type: "rt_r", field: "other" });
    await purgeOnly("other");
    await purgeOnly("gone");

    const events = JSON.stringify(await ok("events.list", { runId }));
    assert.equal(events.includes("zzother"), false, events.slice(0, 1500));
    assert.equal(events.includes("zzgone"), false, events.slice(0, 1500));
  } finally {
    await d.stop();
  }
});

// cleaned: another deleted field of the same change was cleaned away first, so the run reads the change from the copy the purge kept
// remade: a new field or link ("link") took the deleted field's name before the undo. It is another field, and the old value must not be written into it
for (const [cleaned, remade] of [[false, false], [true, false], [false, true], [true, true], [false, "link"]] as const)
test(`while a deleted field is still in the Trash, undoing a run puts back the other fields it changed and says which one it left${cleaned ? ", also after another field was cleaned away" : ""}${remade === "link" ? ", also when a link has its name" : remade ? ", also when a new field has its name" : ""}`, { timeout: 110_000 }, async () => {
  const dir = seededDir();
  const d = await boot(dir);
  try {
    await connect(d);
    const ok = async (cap: string, input: object): Promise<any> => { // standard-ok: answers of many calls, read loosely as a client would
      const r = await call(d, cap, { idempotencyKey: `pt-${++n}`, ...input });
      assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 500)}`);
      return r.data;
    };
    const settle = async () => { for (let i = 0; i < 4; i++) await d.hooks?.pump?.(); };
    const f = (key: string) => ({ key, type: "text", title: key });
    await ok("schema.apply", { ops: [{ op: "type.create", type: "rt_t", def: { title: "T", plural: "Ts", icon: "table", titleField: "name", fields: ["name", "gone", "other", "kept"].map(f) } }] });
    const made = await ok("records.create", { type: "rt_t", fields: { name: "one", gone: "zzgone-old", other: "zzother-old", kept: "kept-old" } });
    const recordId = (made.record?.id ?? made.id) as string;
    const automationId = (await ok("automations.create", { name: "Change one", definition: { triggers: [{ key: "manual" }], nodes: [
      { id: "a", key: "records.update", title: "a", input: { type: "rt_t", recordId, patch: { gone: "zzgone-new", other: "zzother-new", kept: "kept-new" } } },
    ] } })).automation.id;
    await ok("automations.set_enabled", { automationId, enabled: true });
    const runId = (await ok("automations.run", { automationId })).runId;
    await waitFor(async () => { await settle(); return ((await call(d, "runs.get", { runId })).data.run as { status: string }).status === "succeeded" ? true : null; }, 40_000, () => hostLog(d));
    const drop = async (field: string) => {
      const op = { op: "field.drop", type: "rt_t", field };
      const diff = await ok("schema.diff", { ops: [op] });
      await ok("schema.apply", { ops: [op], previewToken: diff.previewToken, confirm: diff.items.filter((i: { destructive?: boolean }) => i.destructive).map((i: { itemKey: string }) => i.itemKey) });
      await settle();
    };
    await drop("other");
    if (cleaned) {
      const space = new DatabaseSync(path.join(dir, "space.db"));
      space.exec("PRAGMA busy_timeout = 5000; UPDATE sc_trash SET expires_at = 1");
      space.close();
      await d.hooks!.runPeriodic("schema.trash_purge");
      await settle();
    }
    await drop("gone");
    if (remade) {
      if (remade === "link") await ok("schema.apply", { ops: [{ op: "type.create", type: "rt_o", def: { title: "O", plural: "Os", icon: "table", titleField: "name", fields: [f("name")] } }] });
      const op = remade === "link" ? { op: "relation.add", type: "rt_t", field: "gone", def: { to: "rt_o", inverse: "ts" } } : { op: "field.add", type: "rt_t", def: f("gone") };
      await ok("schema.apply", { ops: [op] });
      await settle();
    }

    const done = await ok("runs.undo", { runId });
    await settle();
    const fields = (await ok("records.get", { type: "rt_t", recordId })).record.fields;
    assert.equal(fields.kept, "kept-old", JSON.stringify(done));
    assert.equal(fields.gone ?? null, null, "the deleted value was written into the new field: " + JSON.stringify(done));
    assert.match(done.undone.map((u: { summary: string }) => u.summary).join(), /kept.*gone.*deleted since/, JSON.stringify(done));
    if (remade === "link") {
      const space = new DatabaseSync(path.join(dir, "space.db"));
      space.exec("PRAGMA busy_timeout = 5000; UPDATE sc_trash SET expires_at = 1");
      space.close();
      await d.hooks!.runPeriodic("schema.trash_purge");
      await settle();
      const left = JSON.stringify(await ok("events.list", { runId }));
      assert.equal(left.includes("zzgone"), false, left.slice(0, 1500));
    }
  } finally {
    await d.stop();
  }
});
