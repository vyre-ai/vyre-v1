// The clean-up of a deleted field writes history again. A record deleted for good while it runs must not be written again with it.
import test from "node:test";
import assert from "node:assert/strict";
import { mintRecordId } from "../lib/ids.ts";
import { forgetRecord } from "../modules/records/handlers/forget.ts";
import { cleanFields } from "../modules/schema/handlers/purge.ts";
import type { SchemaDeps } from "../modules/schema/projections.ts";
import { openSync } from "../modules/sync/impl.ts";
import { ADA, CONTACT_TYPE, NOW, buildAccess } from "../modules/sync/fixtures/world.ts";

test("a record deleted for good while the clean-up runs is not written into the log again", async () => {
  const access = buildAccess();
  let now = NOW;
  const s = openSync({ access: () => access, clock: () => ++now });
  await s.store.define({ add_types: [CONTACT_TYPE] });
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) {
    const id = mintRecordId();
    ids.push(id);
    await s.store.create("contact", id, { name: `private_${i}_`, phone: "1", region: "eu", owner: ADA });
  }
  const victim = ids[4]!;
  const append = s.host.append.bind(s.host);
  let deleted = false;
  s.host.append = ((event: Parameters<typeof append>[0]) => {
    const out = append(event);
    // the first history copy is written: the clean-up now holds the whole page, the last record included
    if (!deleted && event.type === "record.redacted") {
      deleted = true;
      forgetRecord(s.host, s.host.tx, "contact", victim, ++now);
      s.host.tx.run("DELETE FROM rt_contact WHERE id = ?", victim);
    }
    return out;
  }) as typeof s.host.append;
  await cleanFields({ host: s.host, tx: s.host.tx, store: s.store, now: () => ++now } as unknown as SchemaDeps, "contact", ["phone"]);
  const log = s.host.store.read({ after: 0, limit: 1000 }).map((e) => Buffer.from(e.payload).toString()).join("\n");
  assert.ok(deleted, "the delete never happened");
  assert.ok(log.includes("private_3_"), "the other records keep their history");
  assert.equal(log.includes("private_4_"), false);
  s.host.close();
});
