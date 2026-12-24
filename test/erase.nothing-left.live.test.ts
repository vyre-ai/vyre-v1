// Erased means erased, on a real server: after a person is erased, or deleted for good, no table and no file holds their name, mail or phone. The search goes through every file, so a store added later is noticed.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bootHour } from "./support/member-hour.ts";
import type { Hour } from "./support/member-hour.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

let h: Hour;
const backups = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-erase-backups-"));
before(async () => {
  process.env["VYRE_BACKUP_DIR"] = backups;
  h = await bootHour("nothingleft");
});
after(async () => {
  await h?.stop();
  fs.rmSync(backups, { recursive: true, force: true });
});

interface Who {
  first: string;
  last: string;
  phone: string;
}
const name = (w: Who): string => `${w.first} ${w.last}`;
const mail = (w: Who): string => `${w.first.toLowerCase()}.${w.last.toLowerCase()}@outside.test`;
const call = (cap: string, input: unknown): Promise<Any> => h.owner.call(cap, input as never);

/** Where the person is still written: "file" for raw bytes, "file table.column" for rows a database still answers with. */
function leftOf(w: Who): string[] {
  const words = [w.first, w.last, w.phone.slice(1)].map((x) => x.toLowerCase());
  const has = (v: unknown): boolean => {
    if (typeof v !== "string" && !(v instanceof Uint8Array)) return false;
    const s = (typeof v === "string" ? v : Buffer.from(v).toString("latin1")).toLowerCase();
    return words.some((x) => s.includes(x));
  };
  const out = new Set<string>();
  for (const rel of fs.readdirSync(h.dir, { recursive: true }) as string[]) {
    const file = path.join(h.dir, rel);
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    if (has(fs.readFileSync(file))) out.add(rel);
    if (!rel.endsWith(".db")) continue;
    const db = new DatabaseSync(file, { readOnly: true });
    for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = \x27table\x27").all() as { name: string }[]) {
      let rows: Record<string, unknown>[];
      try {
        rows = db.prepare(`SELECT * FROM "${t.name}"`).all() as Record<string, unknown>[];
      } catch {
        continue; // a virtual table whose tokenizer this process does not have: its shadow tables are read as tables
      }
      for (const r of rows) for (const [k, v] of Object.entries(r)) if (has(v)) out.add(`${rel} ${t.name}.${k}`);
    }
    db.close();
  }
  return [...out].sort();
}

/** A person the way a company meets one: a record, a change, a note, a list filtered by their mail, and a device that synced them. */
async function meet(w: Who): Promise<string> {
  const made = await call("records.create", { type: "contact", fields: { name: name(w), email: mail(w), phone: w.phone }, idempotencyKey: `meet-${w.phone.slice(-4)}` });
  const recordId = made.record.id as string;
  await call("records.update", { type: "contact", recordId, patch: { name: `${name(w)} Jr` }, idempotencyKey: `upd-${w.phone.slice(-4)}` });
  await call("records.comments.add", { type: "contact", recordId, text: `Spoke with ${name(w)} on ${w.phone}`, idempotencyKey: `note-${w.phone.slice(-4)}` });
  await call("records.query", { type: "contact", filter: { field: "email", op: "eq", value: mail(w) } });
  await call("records.search", { type: "contact", q: w.first });
  return recordId;
}
type Change = { id: string; op?: string; fields?: unknown };
/** What a device is told: everything after its cursor (changes and rows to hide), and the cursor it ends at. */
async function pulled(from = 0): Promise<{ changes: Change[]; text: string; cursor: number }> {
  let cursor = from;
  const changes: Change[] = [];
  for (let page = 0; page < 50; page++) {
    const p = await call("sync.pull", { cursor, epoch: 0 });
    changes.push(...p.changes, ...p.hide);
    cursor = p.next;
    if (!p.more) break;
  }
  return { changes, text: JSON.stringify(changes), cursor };
}

test("an erase request leaves nothing of the person, also after a restart", { timeout: 200_000 }, async () => {
  const w: Who = { first: "Zorvathe", last: "Quillfeather", phone: "+15550142233" };
  const other = await call("records.create", { type: "contact", fields: { name: "Ordinary Person" }, idempotencyKey: "other" });
  const recordId = await meet(w);
  assert.ok((await pulled()).text.includes(w.last), "the device had the person before");
  assert.ok(leftOf(w).length > 0, "the search finds a person who is there");

  const finding = await call("governance.erase.find", { subject: { recordId } });
  const include = (finding.groups as { kind: string; count: number }[]).filter((g) => g.count > 0).map((g) => g.kind);
  await call("governance.erase.apply", { findingId: finding.findingId, include, idempotencyKey: "erase-1" });

  assert.equal((await pulled()).text.includes(w.last), false, "a device that syncs later does not get them");
  assert.deepEqual(leftOf(w), []);
  await h.restart();
  assert.deepEqual(leftOf(w), []);
  assert.equal((await call("records.get", { type: "contact", recordId: other.record.id })).record.fields.name, "Ordinary Person");
});

test("delete for good leaves nothing of the person either, and a device that holds them is told", { timeout: 200_000 }, async () => {
  const w: Who = { first: "Brellick", last: "Vantasqua", phone: "+15550177788" };
  const recordId = await meet(w);
  const had = await pulled();
  assert.ok(had.text.includes(w.last));
  await call("records.purge", { type: "contact", recordId, idempotencyKey: "gone-2" });
  assert.deepEqual(leftOf(w), []);
  const told = (await pulled(had.cursor)).changes.filter((c) => c.id === recordId);
  assert.ok(told.some((c) => c.op !== "upsert" && c.op !== "patch"), `a device that synced them is told to drop them: ${JSON.stringify(told)}`);
});

test("emptying the Trash leaves nothing of the person, in another list too", { timeout: 200_000 }, async () => {
  const w: Who = { first: "Quenlow", last: "Marrisgate", phone: "+15550111222" };
  const made = await call("records.create", { type: "company", fields: { name: name(w) }, idempotencyKey: "trash-3" });
  await call("records.delete", { type: "company", recordId: made.record.id });
  await call("records.purge_trashed", { before: Date.now() + 86_400_000_000, idempotencyKey: "empty-3" });
  assert.deepEqual(leftOf(w), []);
});

test("a delete into the Trash keeps the person, so they can come back", { timeout: 200_000 }, async () => {
  const w: Who = { first: "Ostremi", last: "Harrowgate", phone: "+15550199900" };
  const recordId = await meet(w);
  await call("records.delete", { type: "contact", recordId });
  await call("records.restore", { type: "contact", recordId });
  assert.equal((await call("records.get", { type: "contact", recordId })).record.fields.name, `${name(w)} Jr`);
});

test("a backup from before the erase is restored: the erase is done again by itself", { timeout: 300_000 }, async () => {
  const w: Who = { first: "Dravik", last: "Pellingsworth", phone: "+15550133344" };
  const recordId = await meet(w);
  await call("backup.run", {});
  const backupId = await waitFor(async () => (await call("backup.list", {})).backups?.[0]?.backupId as string | undefined);
  const finding = await call("governance.erase.find", { subject: { recordId } });
  const include = (finding.groups as { kind: string; count: number }[]).filter((g) => g.count > 0).map((g) => g.kind);
  await call("governance.erase.apply", { findingId: finding.findingId, include, idempotencyKey: "erase-4" });
  await call("backup.restore", { backupId, confirm: true });
  await waitFor(async () => (fs.existsSync(path.join(h.dir, "restore-pending", "events.db")) ? true : undefined));
  // what a real backup sometimes carries, planted every time: the person's words in the unused space of each database
  for (const file of ["events.db", "modules.db", "space.db"].map((f) => path.join(h.dir, "restore-pending", f))) if (fs.existsSync(file)) leaveBehind(file, name(w));
  await h.restart();
  assert.ok(fs.existsSync(path.join(h.dir, "restore-previous")), "the backup was put in place");
  // the files set aside by the restore are the erased ones; the restored ones must be too
  assert.deepEqual(leftOf(w), []);
  await assert.rejects(() => call("records.get", { type: "contact", recordId }));
});

/** Write the words and delete them again with scrubbing off, so they stay in the file's free pages. */
function leaveBehind(file: string, words: string): void {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA secure_delete = OFF; CREATE TABLE zz_left(x TEXT)");
  for (let i = 0; i < 400; i++) db.prepare("INSERT INTO zz_left VALUES (?)").run(`${words} `.repeat(200));
  db.exec("DROP TABLE zz_left");
  db.close();
  assert.ok(fs.readFileSync(file).includes(words), "the words are left in the file");
}

async function waitFor<T>(read: () => Promise<T | undefined>): Promise<T> {
  for (let i = 0; i < 600; i++) {
    const v = await read();
    if (v !== undefined) return v;
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setTimeout(r, 100));
  }
  return assert.fail("it did not happen");
}
