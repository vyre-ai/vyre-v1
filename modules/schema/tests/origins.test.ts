// @reads /modules/schema/migrations/0001_schema.sql
// A column that looks exactly like the one that was there is still another column (origins.ts), and describe says so when it is asked.
import test from "node:test";
import assert from "node:assert/strict";
import { openSchema } from "../impl.ts";

const ctx = { trace: { traceId: "0123456789abcdef0123456789abcdef" }, emit: () => undefined, actor: "usr_dana" };
const text = (key: string, title: string) => ({ key, title, type: "text" });
const table = (type: string, ...more: unknown[]) => ({ op: "type.create", type, def: { title: "Leads", fields: [text("name", "Name"), text("notes", "Notes"), text("copy", "Notes"), ...more] } });

async function kit() {
  // the clock stands still: two changes in one millisecond are still two
  const s = openSchema({ now: () => 1_800_000_000_000 });
  const apply = (...ops: unknown[]) => {
    const confirm = (ops as { op: string; type: string; field?: string }[]).map((o) => (o.field ? `${o.op}:${o.type}.${o.field}` : `${o.op}:${o.type}`));
    return s.handlers["schema.apply"](ctx, { ops, confirm } as never);
  };
  const origins = async (type = "lead") => (await s.handlers["schema.describe"](ctx, { type, origins: true })).types[0]!.origins!;
  await apply(table("lead"));
  return { s, apply, origins };
}
const rename = (field: string, newKey: string) => ({ op: "field.rename", type: "lead", field, newKey });
const drop = { op: "field.drop", type: "lead", field: "notes" };
const add = { op: "field.add", type: "lead", field: "notes", def: { title: "Notes", type: "text" } };

test("each way to put another column under the same key is told apart", async () => {
  const ways: Record<string, unknown[][]> = {
    "renamed away, a copy added": [[rename("notes", "older"), add]],
    "deleted and made again": [[drop], [add]],
    "two of the same name trade places": [[rename("notes", "tmp"), rename("copy", "notes"), rename("tmp", "copy")]],
    "deleted and brought back": [[drop]],
  };
  for (const [way, changes] of Object.entries(ways)) {
    const { s, apply, origins } = await kit();
    const was = await origins();
    for (const ops of changes) await apply(...ops);
    if (way.endsWith("brought back")) await s.handlers["schema.restore_field"](ctx, { type: "lead", field: "notes" });
    const is = await origins();
    assert.notEqual(is.fields["notes"], was.fields["notes"], way);
    assert.equal(is.table, was.table, way);
    assert.equal(is.fields["name"], was.fields["name"], way);
  }
});

test("a table made again is another table, and its columns start anew", async () => {
  const { apply, origins } = await kit();
  await apply(rename("notes", "older"));
  const was = await origins();
  await apply({ op: "type.drop", type: "lead" });
  await apply(table("lead"));
  const is = await origins();
  assert.notEqual(is.table, was.table);
  assert.deepEqual(is.fields, {});
});

test("a new title, another kind and a change to another column leave it the same column", async () => {
  const { apply, origins } = await kit();
  const was = (await origins()).fields["notes"];
  await apply({ op: "field.update", type: "lead", field: "notes", def: { title: "Remarks" } });
  await apply({ op: "field.retype", type: "lead", field: "notes", toType: "longtext" });
  await apply(rename("copy", "other"), { ...add, field: "more" });
  assert.equal((await origins()).fields["notes"], was);
});

test("a relation is told apart at both ends, also when the other table made it", async () => {
  const { apply, origins } = await kit();
  await apply(table("firm"));
  const link = { op: "relation.add", type: "firm", field: "leads", def: { to: "lead", inverse: "firm" } };
  const cut = { op: "relation.drop", type: "firm", field: "leads" };
  await apply(link);
  const was = [(await origins("firm")).fields["leads"], (await origins()).fields["firm"]];
  assert.ok(was[0] && was[1]);
  await apply(cut);
  await apply(link);
  const is = [(await origins("firm")).fields["leads"], (await origins()).fields["firm"]];
  assert.notEqual(is[0], was[0]);
  assert.notEqual(is[1], was[1]);

  await apply(cut);
  await apply({ op: "type.drop", type: "firm" });
  await apply(table("firm", { key: "leads", title: "Leads", type: "relation", options: { target: "lead" } }));
  const far = (await origins()).fields;
  assert.ok(Object.values(far).includes((await origins("firm")).table!), JSON.stringify(far));
});

test("describe says it only when asked", async () => {
  const { s } = await kit();
  assert.equal("origins" in (await s.handlers["schema.describe"](ctx, { type: "lead" })).types[0]!, false);
});
