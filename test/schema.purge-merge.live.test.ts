// A merge keeps what the surviving record held before, so it can be put back. A deleted field must leave that copy too.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bootHour } from "./support/member-hour.ts";

type Out = { record: { id?: string }; id: string; previewToken: string; items: { destructive?: boolean; itemKey: string }[] };

test("the purge of a field leaves no value of it in any table, also after a merge", async (t) => {
  const h = await bootHour("purge-merge");
  t.after(() => h.stop());
  let n = 0;
  const call = (c: string, input: Record<string, unknown>): Promise<Out> => h.owner.call(c, { idempotencyKey: `m-${++n}`, ...input } as never) as Promise<Out>;
  const settle = async () => { for (let i = 0; i < 4; i++) await h.d.hooks?.pump?.(); };
  const f = (key: string) => ({ key, type: "text", title: key });
  await call("schema.apply", { ops: [{ op: "type.create", type: "rt_m", def: { title: "M", plural: "Ms", icon: "table", titleField: "name", fields: ["name", "gone", "kept"].map(f) } }] });
  const make = async (fields: Record<string, unknown>, type = "rt_m") => {
    const made = await call("records.create", { type, fields });
    return (made.record?.id ?? made.id)!;
  };
  const a = await make({ name: "a", gone: "zzgone-a", kept: "k-a" });
  const b = await make({ name: "b", gone: "zzgone-b", kept: "k-b" });
  await call("records.merge", { type: "rt_m", survivorId: a, mergedIds: [b], picks: { gone: b, kept: b } });
  await settle();

  const purge = async (op: Record<string, unknown>) => {
    const diff = (await h.owner.call("schema.diff", { ops: [op] } as never)) as Out;
    await call("schema.apply", { ops: [op], previewToken: diff.previewToken, confirm: diff.items.filter((i) => i.destructive).map((i) => i.itemKey) });
    await settle();
    const space = new DatabaseSync(path.join(h.dir, "space.db"));
    space.exec("PRAGMA busy_timeout = 5000; UPDATE sc_trash SET expires_at = 1");
    space.close();
    await h.d.hooks!.runPeriodic("schema.trash_purge");
    await settle();
  };
  await purge({ op: "field.drop", type: "rt_m", field: "gone" });

  // the same for a whole type
  await call("schema.apply", { ops: [{ op: "type.create", type: "rt_n", def: { title: "N", plural: "Ns", icon: "table", titleField: "name", fields: ["name", "note"].map(f) } }] });
  const c = await make({ name: "c", note: "zzgone-c" }, "rt_n");
  const d2 = await make({ name: "d", note: "zzgone-d" }, "rt_n");
  await call("records.merge", { type: "rt_n", survivorId: c, mergedIds: [d2], picks: { note: d2 } });
  await settle();
  await purge({ op: "type.drop", type: "rt_n" });

  for (const file of ["events.db", "space.db"]) {
    const d = new DatabaseSync(path.join(h.dir, file));
    d.exec("PRAGMA busy_timeout = 5000");
    const held: string[] = [];
    for (const { name } of d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]) {
      let rows: Record<string, unknown>[];
      try {
        rows = d.prepare(`SELECT * FROM "${name}"`).all() as Record<string, unknown>[];
      } catch {
        continue; // a search table needs its own tokenizer to be read; modules/schema/tests/wipe-free.test.ts looks at its bytes
      }
      if (rows.some((r) => Object.values(r).some((v) => (v instanceof Uint8Array ? Buffer.from(v).toString() : String(v)).includes("zzgone")))) held.push(name);
    }
    d.close();
    assert.deepEqual(held, [], `${file} holds no deleted value`);
  }
});
