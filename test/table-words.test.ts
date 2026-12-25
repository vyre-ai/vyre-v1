// What the card of a held table change says (lib/table-words.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { holdShort, visibleAddress } from "../lib/hold-words.ts";
import { tableWords, tableRows, weightyChanges } from "../lib/table-words.ts";

const tables = { contact: { name: "Clients", columns: { phone: "Phone number", ssn: "Tax number", notes: "Notes" } }, invoice: { name: "Invoices", columns: { total: "Total" } } };
const says = (...ops: unknown[]): string => holdShort("schema.apply", { ops }, { tables });
const leads = { op: "type.create", type: "lead", def: { title: "Lead", plural: "Leads", fields: [{ key: "name", title: "Name" }, { key: "email", title: "Email" }] } };
const OPENS = /who can see or change it, or where it can go/;

test("a new table says its name and columns", () => {
  assert.equal(says(leads), "add the table Leads with Name and Email");
  assert.equal(says({ op: "field.add", type: "contact", field: "due", def: { title: "Due date" } }), "add Due date to Clients");
});

test("what is there already is called what people see today, not what the agent calls it", () => {
  assert.equal(says({ op: "field.drop", type: "contact", field: "phone", def: { title: "Old notes" } }), "delete Phone number from Clients");
  assert.equal(says({ op: "type.drop", type: "invoice", def: { title: "Test", plural: "Tests" } }), "delete the table Invoices");
  assert.equal(says({ op: "field.update", type: "contact", field: "ssn", def: { title: "Notes 2" } }), "change Tax number in Clients and rename it to Notes 2");
  assert.equal(says({ op: "type.update", type: "contact", def: { plural: "Tests" } }), "change the table Clients and rename it to Tests");
  assert.equal(says({ op: "relation.drop", type: "contact", field: "notes" }), "delete the link Notes from Clients");
});

test("a column renamed and then deleted in one call keeps the name people know", () => {
  assert.equal(says({ op: "field.rename", type: "contact", field: "ssn", newKey: "tmp" }, { op: "field.drop", type: "contact", field: "tmp" }), "rename Tax number in Clients to tmp and delete Tax number from Clients");
  // an add that claims a column that is there does not give it a new name
  assert.match(says({ op: "field.add", type: "contact", field: "ssn", def: { title: "Junk" } }, { op: "field.drop", type: "contact", field: "ssn" }), /^delete Tax number from Clients/);
});

test("a name that could not be read is its key, not the agent's word", () => {
  assert.equal(holdShort("schema.apply", { ops: [{ op: "field.drop", type: "pay_roll", field: "net", def: { title: "Junk" } }] }), "delete net from pay roll");
});

test("every delete and every change of who can see it is named, and only the harmless rest is counted", () => {
  const adds = ["a", "b", "c", "d"].map((field) => ({ op: "field.add", type: "invoice", field }));
  const said = says(leads, ...adds, { op: "field.update", type: "contact", field: "ssn", def: { label: "public" } }, { op: "field.drop", type: "contact", field: "phone" }, { op: "field.mergeable", type: "contact", field: "notes", def: { mergeable: true } }, { op: "type.drop", type: "invoice" });
  assert.match(said, /^delete the table Invoices, delete Phone number from Clients, change Tax number in Clients and let everyone see it, guests too, /);
  assert.match(said, /change Notes in Clients and change who can see or change it, or where it can go and 5 more$/);
});

test("more than four of them starts with how many there are", () => {
  const drops = ["phone", "ssn", "notes", "x", "y"].map((field) => ({ op: "field.drop", type: "contact", field }));
  assert.match(says(...drops), /^make 5 changes that delete, rename or open something: delete Phone number/);
  assert.equal(weightyChanges({ ops: [...drops, leads] }), 5);
});

test("any setting about who can see or change it is said", () => {
  for (const def of [{ label: "somethingNew" }, { label: null }, { writeOnlyBy: [] }, { lockAfter: null }, { options: { mergeable: false } }, { somethingNew: 1 }])
    assert.match(says({ op: "field.update", type: "contact", field: "ssn", def }), OPENS, JSON.stringify(def));
  assert.match(says({ op: "field.mergeable", type: "contact", field: "ssn", def: { mergeable: true } }), OPENS);
  assert.match(says({ op: "type.create", type: "x", def: { title: "X", label: "public", fields: [{ key: "a", title: "A" }] } }), /^add the table X and let everyone see it, guests too, with A$/);
  assert.match(says({ op: "type.create", type: "x", def: { title: "X", fields: [{ key: "a", title: "A", options: { mergeable: true } }] } }), OPENS);
  assert.match(says({ op: "type.update", type: "contact", def: { retention: "30d" } }), /set how long it is kept/);
});

test("harmless settings are not made to look like more", () => {
  assert.equal(says({ op: "type.create", type: "x", def: { title: "X", label: "internal" } }), "add the table X");
  assert.equal(says({ op: "field.update", type: "contact", field: "ssn", def: { required: true } }), "change Tax number in Clients");
});

test("characters that hide or reorder text are written out, and a long name is cut", () => {
  assert.match(says({ op: "type.create", type: "x", def: { title: "A\u202eB" } }), /A\[U\+202E\]B/);
  assert.ok(says({ op: "type.create", type: "x", def: { title: "A".repeat(500) } }).length < 90);
});

const withChoices = { deal: { name: "Deals", columns: { stage: "Stage", ref: "Reference" }, choices: { stage: { new: "New", won: "Won", lost: "Lost" } } } };
const rows = (ops: unknown[], now: Parameters<typeof tableRows>[2] = tables): string[] => tableRows({ ops }, visibleAddress, now).map((r) => `${r.label} | ${r.text}`);

test("the list has a row for each change, the deletes first, and leaves nothing out", () => {
  const long = `Long ${"x".repeat(300)} end`;
  const cols = Array.from({ length: 12 }, (_, i) => ({ key: `c${i}`, title: `Column ${i}` }));
  const said = rows([
    ...["a", "b", "c", "d", "e"].map((field) => ({ op: "field.add", type: "invoice", field, def: { title: field === "a" ? long : field } })),
    { op: "type.create", type: "x", def: { title: "X", fields: cols } },
    { op: "field.drop", type: "contact", field: "phone" },
    { op: "type.drop", type: "invoice" },
  ]);
  assert.equal(said.length, 8);
  assert.equal(said[0], "Delete | the table Invoices");
  assert.equal(said[1], "Delete | Phone number from Clients");
  assert.ok(said.some((r) => r.includes(long)), "a long name is whole");
  assert.match(said.at(-1)!, /Column 11/);
  assert.doesNotMatch(said.join(), /\d more/);
});

test("the list says the settings the sentence leaves out", () => {
  const [row] = rows([{ op: "field.add", type: "contact", field: "level", def: { type: "select", title: "Level", required: true, label: "public", options: { choices: ["Low", "High"] } } }]);
  for (const part of [/Level to Clients/, /select/, /required/, /let everyone see it, guests too/, /choices: Low, High/]) assert.match(row!, part);
  assert.match(rows([{ op: "field.retype", type: "contact", field: "ssn", toType: "number" }])[0]!, /Tax number in Clients to number/);
});

test("a choice that is taken out or gets another word is named, in the sentence too", () => {
  const op = { op: "field.update", type: "deal", field: "stage", def: { options: { choices: [{ key: "new", title: "Fresh" }, { key: "won", title: "Won" }] } } };
  assert.match(rows([op], withChoices)[0]!, /take Lost out of its choices/);
  const said = holdShort("schema.apply", { ops: [op] }, { tables: withChoices });
  assert.match(said, /take Lost out of its choices/);
  assert.match(said, /rename its choices New to Fresh/);
});

test("the kind of a column is said in the words of the tables screen", () => {
  const add = (type: string): string => rows([{ op: "field.add", type: "contact", field: "level", def: { type, title: "Level" } }])[0]!;
  assert.match(add("longtext"), /\(long text\)$/);
  assert.match(add("datetime"), /\(date and time\)$/);
  assert.match(add("created_by"), /\(created by\)$/);
  assert.match(add("constructor"), /\(constructor\)$/);
  assert.match(rows([{ op: "field.retype", type: "contact", field: "ssn", toType: "multichoice" }])[0]!, / to multi choice and empty the values that do not fit$/);
});

test("two tables or columns with one name are told apart by their key", () => {
  const twins = { patient: { name: "Patients", columns: { phone: "Phone", phone2: "phone ", fax: "Fax" } }, patient_old: { name: "patients", columns: { phone: "Phone" } }, visit: { name: "Visits", columns: {} } };
  const one = (op: Record<string, unknown>): string => rows([op], twins)[0]!;
  assert.equal(one({ op: "type.drop", type: "patient" }), "Delete | the table Patients (patient)");
  assert.equal(one({ op: "type.drop", type: "patient_old" }), "Delete | the table patients (patient_old)");
  assert.equal(one({ op: "field.drop", type: "patient", field: "phone2" }), "Delete | phone (phone2) from Patients (patient)");
  assert.equal(one({ op: "field.drop", type: "patient_old", field: "phone" }), "Delete | Phone from patients (patient_old)");
  assert.equal(one({ op: "type.drop", type: "visit" }), "Delete | the table Visits");
  // the sentence on top cuts a long name, never the key behind it
  const long = "Patients of the clinic in the old town and the harbour";
  const cut = tableWords({ ops: [{ op: "type.drop", type: "b" }] }, visibleAddress, { a: { name: long, columns: {} }, b: { name: long, columns: {} } })!;
  assert.match(cut, /\.\.\. \(b\)$/);
});

test("a new table or a new name that is taken already says so", () => {
  const twins = { patient: { name: "Patients", columns: { phone: "Phone", fax: "Fax" } }, visit: { name: "Visits", columns: {} } };
  const all = (...ops: unknown[]): string[] => rows(ops, twins);
  assert.match(all({ op: "type.create", type: "p2", def: { title: "Patient", plural: "Patients" } })[0]!, /^Add \| another table called Patients \(p2\)/);
  assert.match(all({ op: "type.update", type: "visit", def: { plural: "Patients" } })[0]!, /rename it to Patients, a name another table has/);
  assert.match(all({ op: "field.update", type: "patient", field: "fax", def: { title: "Phone" } })[0]!, /rename it to Phone, a name another column has/);
  // its own name is not taken, and a column that got another key is one column
  assert.doesNotMatch(all({ op: "type.update", type: "visit", def: { plural: "Visits", retention: "30d" } })[0]!, /another|rename/);
  assert.deepEqual(all({ op: "field.rename", type: "patient", field: "fax", newKey: "tmp" }, { op: "field.drop", type: "patient", field: "tmp" }), ["Rename | Fax in Patients to tmp", "Delete | Fax from Patients"]);
});

test("a change of kind says how many values it empties, and which choices go", () => {
  const retype = (more: Record<string, unknown> = {}) => ({ op: "field.retype", type: "contact", field: "notes", toType: "number", ...more });
  const said = (op: Record<string, unknown>, empties?: Record<string, { lost: number; of: number }>, now: Parameters<typeof tableRows>[2] = tables): string => {
    const [row] = tableRows({ ops: [op] }, visibleAddress, now, empties);
    const short = holdShort("schema.apply", { ops: [op] }, { tables: now, ...(empties ? { empties } : {}) });
    for (const part of [/empty [^(]*\([^)]*\)/, /empty the values that do not fit/]) assert.equal(part.exec(short)?.[0], part.exec(row!.text)?.[0], "the sentence and the list say the same");
    return row!.text;
  };
  const n = (lost: number, of: number) => ({ "contact.notes": { lost, of } });
  assert.equal(said(retype(), n(2, 3)), "the kind of Notes in Clients to number and empty 2 of its 3 values (they do not fit)");
  assert.match(said(retype(), n(1, 3)), /empty 1 of its 3 values \(it does not fit\)$/);
  assert.match(said(retype(), n(3, 3)), /empty all 3 values \(they do not fit\)$/);
  assert.match(said(retype(), n(1, 1)), /empty its only value \(it does not fit\)$/);
  assert.doesNotMatch(said(retype(), n(0, 3)), /empty/);
  assert.match(said(retype()), /empty the values that do not fit$/, "a count that is not known is not kept quiet");
  assert.doesNotMatch(said(retype({ toType: "sealed" })), /empty/);

  const stage = { op: "field.retype", type: "deal", field: "stage", toType: "multichoice", def: { options: { choices: [{ key: "new", title: "New" }] } } };
  const both = said(stage, { "deal.stage": { lost: 3, of: 3 } }, withChoices);
  assert.match(both, /take Won and Lost out of its choices/);
  assert.match(both, /empty all 3 values/);
});

test("who can see a table or column is said by who that is, and the list says which AI services may read it", () => {
  const levels = { public: ["let everyone see it, guests too", "any AI service may read it"], internal: ["let members see it but not guests", "any AI service may read it"], confidential: ["let only admins and builders see it", "only approved AI services may read it"], restricted: ["let only admins see it", "no AI service may read it"] };
  for (const [label, [who, ai]] of Object.entries(levels))
    for (const op of [{ op: "type.update", type: "contact", def: { label } }, { op: "field.update", type: "contact", field: "ssn", def: { label } }]) {
      assert.ok(says(op).endsWith(` and ${who}`), says(op));
      const [row] = tableRows({ ops: [op] }, visibleAddress, tables);
      assert.ok(row!.text.includes(who!) && row!.text.includes(ai!), row!.text);
      assert.equal(weightyChanges({ ops: [op] }), 1);
    }
  // another setting beside it is still said, and so is a column of a new table
  const both = says({ op: "field.update", type: "contact", field: "ssn", def: { label: "public", writeOnlyBy: [] } });
  assert.match(both, /let everyone see it, guests too/);
  assert.match(both, OPENS);
  const open = { op: "type.create", type: "x", def: { title: "X", fields: [{ key: "a", title: "A", label: "public" }] } };
  assert.match(says(open), OPENS);
  assert.match(tableRows({ ops: [open] }, visibleAddress, tables)[0]!.text, /with A \(let everyone see it, guests too, any AI service may read it\)$/);
});
