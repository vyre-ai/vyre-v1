// A held change of a table is about the table the person read about (stands-tables.ts): when that one changed while the question waited, the press does nothing and the question closes.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, reasonOf } from "../fixtures/db.ts";
import { alice, as, bot, parkInput } from "../fixtures/seed.ts";

type Column = { key: string; title: string; type: string; options?: unknown };
type Table = { key: string; title: string; plural: string; version: number; fields: Column[]; origins?: { table?: string; fields: Record<string, string> } };
const payroll = (...fields: Column[]): Table => ({ key: "payroll", title: "Payroll", plural: "Payroll", version: 1, fields, origins: { table: "sch_1", fields: {} } });
type Item = { itemKey: string; lost?: number; affectedRows: number };
const junk = { key: "junk", title: "Junk", type: "text" };
const salary = { key: "salary", title: "Salary", type: "number" };

async function asked(ops: unknown[], first: Table[], items: Item[] | null = []) {
  const h = harness();
  let counted = items;
  h.callee("schema.diff", () => {
    if (!counted) throw new Error("not now");
    return { items: counted };
  });
  let now: Table[] | null = first;
  let fails: { code: string; message: string } | null = null;
  h.callee("schema.describe", () => {
    if (!now) throw new Error("not now");
    return { types: now };
  });
  h.callee("tasks.create", () => ({ task: { id: "tsk_1" } }));
  h.callee("tasks.get", () => ({ task: { blocks: [] } }));
  h.callee("tasks.held_revise", () => ({ ok: true }));
  h.callee("gate.deny", () => ({ ok: true }));
  h.callee("schema.apply", () => {
    if (fails) throw Object.assign(new Error(fails.message), { error: fails });
    return { ok: true };
  });
  const p: { holdId: string; taskId: string } = await h.call("gate.park", parkInput({ capName: "schema.apply", input: { ops } }), as(bot));
  const block = (h.callsTo("tasks.create")[0] as { input?: { blocks: { data: Record<string, unknown> }[] }; blocks?: { data: Record<string, unknown> }[] });
  return {
    card: (block.input?.blocks ?? block.blocks)![0]!.data,
    becomes: (t: Table[] | null) => (now = t),
    counts: (i: Item[] | null) => (counted = i),
    looks: () => h.callsTo("schema.diff").length,
    failsWith: (code: string, message: string) => (fails = { code, message }),
    press: (): Promise<unknown> =>
      h.call(
        "gate.release",
        { ...p, approvalToken: h.sealToken({ task: p.taskId, hold: p.holdId, decision: "dec_1", hash: "ph_1", by: alice.id, forPerson: null, device: "dev_1", exp: h.now() + 600_000 }) },
        { id: alice.id, kind: "person", device: "dev_1" },
      ),
    ran: () => h.callsTo("schema.apply").length,
    closed: () => h.callsTo("gate.deny").length,
  };
}
const dropJunk = [{ op: "field.drop", type: "payroll", field: "junk" }];
const refused = (p: Promise<unknown>, reason: string) => assert.rejects(p, (e) => (assert.equal(reasonOf(e), reason), true));

test("a column that got the key of the one on the card is not deleted, and the question closes", async () => {
  const s = await asked(dropJunk, [payroll(junk, salary)]);
  assert.match(String(s.card["wants"]), /delete Junk from Payroll/);
  assert.deepEqual(s.card["rows"], [{ label: "Delete", text: "Junk from Payroll" }]);
  s.becomes([payroll({ ...junk, key: "old" }, { ...salary, key: "junk" })]);
  await refused(s.press(), "closed");
  assert.equal(s.ran(), 0);
  assert.equal(s.closed(), 1);
});

test("a table that is gone, or a new one under the same key, closes the question", async () => {
  for (const after of [[], [{ ...payroll(junk, salary), title: "Clients", plural: "Clients" }]]) {
    const s = await asked(dropJunk, [payroll(junk, salary)]);
    s.becomes(after);
    await refused(s.press(), "closed");
    assert.equal(s.ran(), 0);
  }
});

test("a whole table that is deleted is the one with the columns the person knew", async () => {
  const s = await asked([{ op: "type.drop", type: "payroll" }], [payroll(junk)]);
  s.becomes([payroll(junk, salary)]);
  await refused(s.press(), "closed");
  assert.equal(s.ran(), 0);
});

test("a column or a table that only looks the same closes the question", async () => {
  const same = payroll(junk, salary);
  const dropAll = [{ op: "type.drop", type: "payroll" }];
  for (const [ops, origins] of [
    [dropJunk, { table: "sch_1", fields: { junk: "sch_2" } }],
    [dropJunk, { table: "sch_2", fields: {} }],
    [dropAll, { table: "sch_2", fields: {} }],
    [dropAll, { table: "sch_1", fields: { salary: "sch_2" } }],
  ] as const) {
    const s = await asked([...ops], [same]);
    s.becomes([{ ...same, origins }]);
    await refused(s.press(), "closed");
    assert.equal(s.ran(), 0);
    assert.equal(s.closed(), 1);
  }
});

test("another column that was replaced does not close the question", async () => {
  const s = await asked(dropJunk, [payroll(junk, salary)]);
  s.becomes([{ ...payroll(junk, salary), origins: { table: "sch_1", fields: { salary: "sch_2" } } }]);
  await s.press();
  assert.equal(s.ran(), 1);
});

test("tables that do not say which ones they are count as not read", async () => {
  const s = await asked(dropJunk, [payroll(junk, salary)]);
  const { origins: _origins, ...bare } = payroll(junk, salary);
  s.becomes([bare]);
  await refused(s.press(), "unchecked");
  assert.equal(s.ran(), 0);
  assert.equal(s.closed(), 0);
});

test("nothing changed, or only another column did: the first press does it", async () => {
  for (const after of [[payroll(junk, salary)], [{ ...payroll(junk, { ...salary, title: "Pay" }), version: 2 }]]) {
    const s = await asked(dropJunk, [payroll(junk, salary)]);
    s.becomes(after);
    await s.press();
    assert.equal(s.ran(), 1);
    assert.equal(s.closed(), 0);
  }
});

test("tables that can not be read at the press: nothing is done, and the question stays", async () => {
  const s = await asked(dropJunk, [payroll(junk, salary)]);
  s.becomes(null);
  await refused(s.press(), "unchecked");
  assert.equal(s.ran(), 0);
  assert.equal(s.closed(), 0);
  s.becomes([payroll(junk, salary)]);
  await s.press();
  assert.equal(s.ran(), 1, "the same question goes once they can be read");
});

test("a change the table itself refuses closes the question, and a passing fault does not", async () => {
  const s = await asked(dropJunk, [payroll(junk, salary)]);
  s.failsWith("internal.unexpected", "Busy.");
  await assert.rejects(s.press());
  assert.equal(s.closed(), 0);
  s.failsWith("validation.precondition_failed", "The column is used by a view.");
  await refused(s.press(), "closed");
  assert.equal(s.closed(), 1);
});

const toNumber = [{ op: "field.retype", type: "payroll", field: "junk", toType: "number" }];
const losing = (lost: number): Item[] => [{ itemKey: "field.retype:payroll.junk", lost, affectedRows: 3 }];

test("a change of kind says how many values it empties, and closes when that number changed", async () => {
  const s = await asked(toNumber, [payroll(junk, salary)], losing(1));
  assert.match(String(s.card["wants"]), /empty 1 of its 3 values \(it does not fit\)/);
  assert.match(JSON.stringify(s.card["rows"]), /empty 1 of its 3 values/);
  s.counts(losing(2));
  await refused(s.press(), "closed");
  assert.equal(s.ran(), 0);

  const same = await asked(toNumber, [payroll(junk, salary)], losing(1));
  same.counts([{ ...losing(1)[0]!, affectedRows: 4 }]);
  await same.press();
  assert.equal(same.ran(), 1, "one more value that fits changes nothing for the person");
});

test("a count that can not be read at the press: nothing is done, and the question stays", async () => {
  const s = await asked(toNumber, [payroll(junk, salary)], losing(1));
  s.counts(null);
  await refused(s.press(), "unchecked");
  assert.equal(s.ran(), 0);
  assert.equal(s.closed(), 0);
});

test("values are only counted where a kind changes", async () => {
  const s = await asked(dropJunk, [payroll(junk, salary)]);
  assert.equal(s.looks(), 0);
});
