// Sealing a field (modules/schema/handlers/seal.ts) takes the plaintext out of every copy. The idempotency table keeps the answer of each keyed write, and a record write answers with the record,
// so an old create or update holds the value in its result. This blanks that field in those answers (the answer stays, so a retry of the key still gets one) and scrubs the freed pages.
import { truncateWal } from "../../../lib/wal.ts";
import type { DatabaseSync } from "node:sqlite";

const isSealedValue = (v: unknown): boolean =>
  !!v && typeof v === "object" && typeof (v as { sealed?: unknown }).sealed === "string";

/** Remove `field` from every `fields` object next to `type`: the shape of a record row in an answer. In a saved view of the type last saved by `until`, a condition on the field loses what it compares with and
 * names a field no type can have, as the stored view does (modules/schema/handlers/purge.ts). Answers true when something changed. */
function blank(node: unknown, type: string, field: string, until: number, inView = false): boolean {
  let hit = false;
  if (!node || typeof node !== "object") return false;
  const o = node as Record<string, unknown>;
  const f = o["fields"] as Record<string, unknown> | undefined;
  if (o["type"] === type && f && typeof f === "object" && !Array.isArray(f) && field in f && !isSealedValue(f[field])) {
    delete f[field];
    hit = true;
  }
  const view = inView || (o["type"] === type && typeof o["viewId"] === "string" && Number(o["updatedAt"]) <= until);
  if (view && String(o["field"]).split(".")[0] === field && o["value"] != null && o["value"] !== "" && !isSealedValue(o["value"])) {
    o["field"] = `${field} (deleted)`;
    o["value"] = "";
    hit = true;
  }
  for (const v of Object.values(o)) hit = blank(v, type, field, until, view) || hit;
  return hit;
}

export function forgetField(db: DatabaseSync, type: string, field: string, until = Number.MAX_SAFE_INTEGER): number {
  const dec = new TextDecoder();
  const enc = new TextEncoder();
  let n = 0;
  db.exec("PRAGMA secure_delete = ON");
  const rows = db
    .prepare("SELECT key, result FROM idempotency WHERE result IS NOT NULL AND instr(result, ?) > 0")
    .all(field) as { key: string; result: Uint8Array | string }[];
  for (const r of rows) {
    let json: unknown;
    try {
      json = JSON.parse(typeof r.result === "string" ? r.result : dec.decode(r.result));
    } catch {
      continue;
    }
    if (!blank(json, type, field, until)) continue;
    const text = JSON.stringify(json);
    db.prepare("UPDATE idempotency SET result = ? WHERE key = ?").run(
      typeof r.result === "string" ? text : enc.encode(text),
      r.key,
    );
    n++;
  }
  if (n) {
    truncateWal(db);
    db.exec("VACUUM");
    truncateWal(db);
  }
  return n;
}
