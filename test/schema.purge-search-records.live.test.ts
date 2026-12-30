// Records removed for good one by one leave none of their words in the search index file (raw bytes of every database file are read).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { boot, h, files, fill, settle } from "./support/purge-search.ts";

boot("searchrec");

test("after records are removed for good their words are not in the search index, also on a bigger index", async () => {
  await fill("tp_rec", "rec", 600);
  const rows = (await h.owner.call("records.query", { type: "tp_rec", limit: 30 })).rows as Array<{ id: string; fields: { note: string } }>;
  const words = rows.map((r) => r.fields.note.split(" ")[0]!);
  for (const r of rows) await h.owner.call("records.delete", { type: "tp_rec", recordId: r.id });
  await settle();
  for (const [i, r] of rows.entries()) await h.owner.call("records.purge", { type: "tp_rec", recordId: r.id, idempotencyKey: `p-${i}` });
  await settle();
  const kept = () => files(h.dir).map((f) => [path.basename(f), words.filter((w) => fs.readFileSync(f).includes(w)).length]).filter(([, c]) => c);
  // the consumers clear their entries a moment later: asked again until nothing is left, for at most 20 passes
  for (let pass = 0; pass < 20 && kept().length; pass++) await settle();
  assert.deepEqual(kept(), []);
});
