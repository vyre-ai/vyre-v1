// Delete for good, on a real server: the words leave the list search and new rows are still made. A Vyre that was already blocked (its index made by an older version) heals when it starts.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bootHour } from "./support/member-hour.ts";
import type { Hour } from "./support/member-hour.ts";

let h: Hour;
before(async () => {
  h = await bootHour("purgesearch");
});
after(async () => {
  await h?.stop();
});

/** The database that holds the contact list's search, opened beside the running server. */
function searchDb(): DatabaseSync {
  const found = (fs.readdirSync(h.dir, { recursive: true }) as string[]).filter((f) => f.endsWith(".db"));
  for (const f of found) {
    const db = new DatabaseSync(path.join(h.dir, f));
    if (db.prepare("SELECT 1 AS x FROM sqlite_master WHERE name = 'qx_contact_fts'").get()) return db;
    db.close();
  }
  return assert.fail("no database holds the contact search");
}

type Made = { record: { id: string } };
const make = async (name: string): Promise<string> =>
  ((await h.owner.call("records.create", { type: "contact", fields: { name, email: `${name}@outside.test` } } as never)) as Made).record.id;
const forGood = (id: string): Promise<unknown> => h.owner.call("records.purge", { type: "contact", recordId: id, idempotencyKey: `purge-${id}` } as never);
const found = async (q: string): Promise<number> => ((await h.owner.call("records.search", { type: "contact", q } as never)) as { rows: unknown[] }).rows.length;

test("deleting the newest contact for good does not block the next one", { timeout: 100_000 }, async () => {
  await make("ordinary");
  await forGood(await make("zebrawood"));
  await make("replacement");
  assert.equal(await found("zebrawood"), 0);
  assert.equal(await found("replacement"), 1);
});

test("a Vyre that is already blocked heals when it starts", { timeout: 100_000 }, async () => {
  const gone = await make("quillfeather");
  const db = searchDb();
  db.exec("DROP TRIGGER qx_contact_fts_ad"); // as every version before this one left it
  db.close();
  await forGood(gone);
  await assert.rejects(() => make("refused"), "blocked, as an older version would be");
  await h.restart();
  await make("after");
  assert.equal(await found("after"), 1);
  assert.equal(await found("quillfeather"), 0);
});
