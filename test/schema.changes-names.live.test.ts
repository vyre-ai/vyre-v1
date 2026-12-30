// A member of the company is not told the names of deleted fields, neither in the list of changes nor in the schema Trash; who may change the record type still is. Booted daemon, two people.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, seededDir } from "./memory-live-kit.ts";
import { join } from "./project-goal-kit.ts";

test("the names of deleted and renamed fields in the list of changes", async () => {
  const d = await boot(seededDir());
  try {
    await connect(d);
    const bea = await join(d, "bea");
    let n = 0;
    const apply = async (op: object): Promise<void> => {
      const diff = await call(d, "schema.diff", { ops: [op] });
      const items = (diff.data as unknown as { items: Array<{ destructive?: boolean; itemKey: string }>; previewToken: string });
      const r = await call(d, "schema.apply", { ops: [op], previewToken: items.previewToken, confirm: items.items.filter((i) => i.destructive).map((i) => i.itemKey), idempotencyKey: `scn-${++n}` });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      await d.hooks?.pump?.();
    };
    const f = (key: string, title = key) => ({ key, type: "text", title });
    await apply({ op: "type.create", type: "rt_n", def: { title: "Thing", plural: "Things", icon: "table", titleField: "name", fields: [f("name")] } });
    await apply({ op: "field.add", type: "rt_n", field: "secretcode", def: f("secretcode", "Zebracode") });
    await apply({ op: "field.add", type: "rt_n", field: "stays", def: f("stays", "Staysfield") });
    await apply({ op: "field.add", type: "rt_n", field: "oldname", def: f("oldname", "Quokkaold") });
    await apply({ op: "field.rename", type: "rt_n", field: "oldname", newKey: "newname" });
    const seen = async (): Promise<string> => (await bea("schema.changes.list", { type: "rt_n" })).body;
    assert.match(await seen(), /Zebracode/, "a field that is there is named");
    await apply({ op: "field.drop", type: "rt_n", field: "secretcode" });
    const after = await seen();
    assert.doesNotMatch(after, /Zebracode|secretcode/i, after);
    assert.match(after, /Quokkaold/, "a renamed field is not a deleted one");
    assert.match(after, /Staysfield/, "the other changes still say what they did");
    assert.match(after, /Changed fields of Thing/);
    // the Trash is not a member's to list at all
    const bin = await bea("schema.trash.list", {});
    assert.doesNotMatch(bin.body, /secretcode/, "nor in the Trash");
    const owner = JSON.stringify((await call(d, "schema.changes.list", { type: "rt_n" })).data);
    assert.match(owner, /Zebracode/);
    assert.match(JSON.stringify((await call(d, "schema.trash.list", {})).data), /secretcode/);
    assert.equal((await call(d, "schema.restore_field", { type: "rt_n", field: "secretcode", idempotencyKey: "scn-back" })).status, 200);
    assert.match(await seen(), /Zebracode/, "brought back, it is named again");

    // a field renamed and then deleted: none of its older names stays
    await apply({ op: "field.drop", type: "rt_n", field: "newname" });
    assert.doesNotMatch(await seen(), /Quokkaold|oldname|newname/i);

    // both ends of a removed link
    await apply({ op: "type.create", type: "rt_m", def: { title: "Other", plural: "Others", icon: "table", titleField: "name", fields: [f("name")] } });
    await apply({ op: "relation.add", type: "rt_n", field: "nearlink", def: { to: "rt_m", inverse: "farlink", title: "Nearlink", inverseTitle: "Farlink", cardinality: "many_to_one" } });
    await apply({ op: "relation.drop", type: "rt_n", field: "nearlink" });
    assert.doesNotMatch((await bea("schema.changes.list", {})).body, /nearlink|farlink/i);

    // a whole kind of record deleted: its fields went with it
    await apply({ op: "type.create", type: "rt_c", def: { title: "Cthree", plural: "Cthrees", icon: "table", titleField: "name", fields: [f("name")] } });
    await apply({ op: "field.add", type: "rt_c", field: "ztype", def: f("ztype", "Ztypesecret") });
    await apply({ op: "type.drop", type: "rt_c" });
    assert.doesNotMatch((await bea("schema.changes.list", {})).body, /ztype/i);
    assert.match(JSON.stringify((await call(d, "schema.changes.list", {})).data), /Ztypesecret/);
    // made again under the same name: the new fields are named, the old ones stay untold
    await apply({ op: "type.create", type: "rt_c", def: { title: "Cthree", plural: "Cthrees", icon: "table", titleField: "name", fields: [f("name")] } });
    await apply({ op: "field.add", type: "rt_c", field: "fresh", def: f("fresh", "Freshfield") });
    const again = (await bea("schema.changes.list", {})).body;
    assert.match(again, /Freshfield/);
    assert.doesNotMatch(again, /ztype/i);
  } finally {
    await d.stop();
  }
});
