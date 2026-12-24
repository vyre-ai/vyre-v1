// Asks an upgraded Space about the pre-upgrade copy, and erases a person.
//   node test/upgrade-1-to-2/copy-check.ts <work dir with WITNESS.json> <base url> list|erase
// list: prints the pre-upgrade rows of backup.list. erase: finds a made-up customer record and erases it (governance.erase.find then apply), as the owner.
import fs from "node:fs";
import path from "node:path";

const [work, base, what] = process.argv.slice(2);
type Json = Record<string, any>; // standard-ok: JSON of unknown shape, read by a test tool
const W = JSON.parse(fs.readFileSync(path.join(work!, "WITNESS.json"), "utf8")) as Json;
const O = (W.sessions as Json[]).find((s) => s["person"] === "owner")!["token"] as string;
let n = 0;
async function raw(cap: string, input: Json): Promise<{ status: number; data: Json; error?: Json }> {
  const r = await fetch(`${base}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${O}` },
    body: JSON.stringify({ idempotencyKey: `copy:${n++}:${Math.random().toString(36).slice(2)}`, ...input }),
  });
  const b = (await r.json().catch(() => ({}))) as Json;
  return { status: r.status, data: (b.data ?? {}) as Json, ...(b.error ? { error: b.error as Json } : {}) };
}
if (what === "list") {
  const r = await raw("backup.list", {});
  const rows = ((r.data["backups"] as Json[]) ?? []).filter((x) => String(x["backupId"]).startsWith("bkp_preup_"));
  console.log(`   backup.list: HTTP ${r.status}, ${rows.length} pre-upgrade copies listed${rows[0] ? `: ${rows[0]["kind"]}, ${rows[0]["sizeBytes"]} bytes, "${rows[0]["target"]}"` : ""}`);
} else {
  const q = await raw("records.query", { type: "customer", limit: 1 });
  const recordId = String(JSON.stringify(q.data).match(/"(rec_[0-9a-f]+)"/)?.[1] ?? "");
  const found = await raw("governance.erase.find", { subject: { recordId } });
  console.log(`   record to erase: ${recordId ? "found" : "none"}`);
  const id = String(found.data["findingId"] ?? found.data["id"] ?? "");
  console.log(`   erase.find: HTTP ${found.status}${found.error ? ` ${found.error["code"]} ${found.error["message"]}` : ""} finding ${id ? "made" : "none"}`);
  if (id) {
    const done = await raw("governance.erase.apply", { findingId: id, include: ["records"] });
    console.log(`   erase.apply: HTTP ${done.status}${done.error ? ` ${done.error["code"]} ${done.error["message"]}` : ""}`);
  }
}
