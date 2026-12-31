// Delete for good rewrites the database files: a long text leaves words in their unused space and in the search index, and a file that is busy is rewritten later.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bootHour } from "./support/member-hour.ts";
import type { Hour } from "./support/member-hour.ts";
import { leftOf as leftOnDisk, mail, meet as meetPerson, name, waitFor } from "./support/erased-person.ts";
import type { Who } from "./support/erased-person.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

let h: Hour;
const backups = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-erase-backups-"));
before(async () => {
  process.env["VYRE_BACKUP_DIR"] = backups;
  h = await bootHour("eraserewrite");
});
after(async () => {
  await h?.stop();
  fs.rmSync(backups, { recursive: true, force: true });
});

const call = (cap: string, input: unknown): Promise<Any> => h.owner.call(cap, input as never);
const leftOf = (w: Who): string[] => leftOnDisk(h, w);
const meet = (w: Who): Promise<string> => meetPerson(h, w);

test("a contact with a long note, deleted for good: the words are gone from the unused space of the files and from the search index too", { timeout: 120_000 }, async () => {
  await call("schema.apply", { idempotencyKey: "add-notes", ops: [{ op: "field.add", type: "contact", field: "notes", def: { type: "text", title: "Notes" } }] });
  // a fresh start: a delete for good before this one has already told the open database to overwrite what it frees
  await h.restart();
  const w: Who = { first: "Brellick", last: "Vantasqua", phone: "+15550177781" };
  const near = await call("records.create", { type: "contact", fields: { name: "Nearby Neighbour" }, idempotencyKey: "near" });
  const recordId = await meet(w);
  await call("records.create", { type: "contact", fields: { name: "Later Neighbour" }, idempotencyKey: "later" });
  await call("records.purge", { type: "contact", recordId: near.record.id, idempotencyKey: "gone-near" });
  await h.restart();
  // a note longer than one page of the file: an ordinary write frees such pages with the words still in them
  await call("records.update", { type: "contact", recordId, patch: { notes: `${name(w)} called about the house and the loan. `.repeat(400) }, idempotencyKey: "long-note" });
  await h.d.hooks?.pump?.(); // Vyre's own search has read the note too
  assert.ok(leftOf(w).some((x) => x.startsWith("modules.db search_")), "search holds the person before");
  await call("records.update", { type: "contact", recordId, patch: { notes: "Short now." }, idempotencyKey: "short-note" });
  await h.d.hooks?.pump?.();
  await call("records.purge", { type: "contact", recordId, idempotencyKey: "gone-long-note" });
  assert.deepEqual(leftOf(w), []);
  // the next contact gets the number the deleted one had: it must not be found under their name
  await call("records.create", { type: "contact", fields: { name: "Someone Else" }, idempotencyKey: "after-long-note" });
  const found = async (q: string): Promise<string[]> => (await call("records.search", { type: "contact", q })).rows.map((r: Any) => r.fields.name);
  assert.deepEqual(await found(w.first), []);
  assert.deepEqual(await found("Later"), ["Later Neighbour"], "who stays is found under their own name after the files were rewritten");
  assert.deepEqual(await found("Someone"), ["Someone Else"]);
});

test("a delete for good while a file is busy: the rest is done, and the file is rewritten at the next start", { timeout: 120_000 }, async () => {
  await h.restart();
  const w: Who = { first: "Tavrosk", last: "Winmarrow", phone: "+15550177799" };
  const recordId = await meet(w);
  await call("records.update", { type: "contact", recordId, patch: { notes: `${name(w)} called about the house and the loan. `.repeat(400) }, idempotencyKey: "busy-note" });
  await h.d.hooks?.pump?.();
  const reader = new DatabaseSync(path.join(h.dir, "modules.db"), { readOnly: true });
  reader.exec("BEGIN");
  reader.prepare("SELECT count(*) FROM sqlite_master").get();
  await call("records.purge", { type: "contact", recordId, idempotencyKey: "gone-busy" });
  const owed = path.join(h.dir, "rewrite-owed");
  assert.ok(fs.existsSync(owed), "the rewrite is still owed");
  assert.deepEqual(leftOf(w).filter((x) => x.includes(" ")), [], "no table holds them, busy file or not");
  reader.exec("COMMIT");
  reader.close();
  await h.restart();
  assert.equal(fs.existsSync(owed), false);
  assert.deepEqual(leftOf(w), []);
});

test("a person with several records is erased: the files are rewritten once, not once for each record", { timeout: 120_000 }, async () => {
  const w: Who = { first: "Ulmarick", last: "Sedgeholt", phone: "+15550166601" };
  const recordId = await meet(w);
  const second = { ...w, last: "Sedgeholt-Two", phone: "+15550166602" };
  await meet(second);
  const finding = await call("governance.erase.find", { subject: { recordId, email: mail(second) } });
  const records = (finding.groups as { kind: string; count: number }[]).find((g) => g.kind === "records")?.count ?? 0;
  assert.ok(records > 1, `the request finds several records: ${records}`);
  // sqlite counts this number up by one with each rewrite of the file
  const rewrites = (): number => {
    const db = new DatabaseSync(path.join(h.dir, "modules.db"), { readOnly: true });
    const v = db.prepare("PRAGMA schema_version").get() as { schema_version: number };
    db.close();
    return v.schema_version;
  };
  const was = rewrites();
  await call("governance.erase.apply", { findingId: finding.findingId, include: ["records"], idempotencyKey: "erase-many" });
  assert.equal(rewrites() - was, 1);
  assert.equal(fs.existsSync(path.join(h.dir, "rewrite-owed")), false);
});

test("a file that is busy for a moment: the delete waits for it and nothing is left, without a restart", { timeout: 120_000 }, async () => {
  const w: Who = { first: "Yandrith", last: "Coppermoor", phone: "+15550177733" };
  const recordId = await meet(w);
  await call("records.update", { type: "contact", recordId, patch: { notes: `${name(w)} called about the house and the loan. `.repeat(400) }, idempotencyKey: "moment-note" });
  await h.d.hooks?.pump?.(); // Vyre's own search has read the note: the case where its index kept a word
  const reader = new DatabaseSync(path.join(h.dir, "modules.db"), { readOnly: true });
  reader.exec("BEGIN");
  reader.prepare("SELECT count(*) FROM sqlite_master").get();
  const owed = path.join(h.dir, "rewrite-owed");
  const purge = call("records.purge", { type: "contact", recordId, idempotencyKey: "gone-moment" });
  await waitFor(async () => (fs.existsSync(owed) ? true : undefined));
  reader.exec("COMMIT");
  reader.close();
  await purge;
  assert.equal(fs.existsSync(owed), false);
  assert.deepEqual(leftOf(w), []);
});
