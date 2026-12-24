// Prints rows of one table from a census, by key, shortened: to read what a lost or changed row was.
//   node test/upgrade-1-to-2/show-rows.ts <census.json> <table> <key> [key ...]      (a key as the compare prints it; with no key, the first three rows)
import fs from "node:fs";

const [file, table, ...keys] = process.argv.slice(2);
if (!file || !table) {
  console.error("usage: node test/upgrade-1-to-2/show-rows.ts <census.json> <table> [key ...]");
  process.exit(2);
}
type Row = Record<string, unknown>;
const c = JSON.parse(fs.readFileSync(file, "utf8")) as { dbs: Record<string, Record<string, { pk: string[]; rows: Record<string, Row> }>> };
for (const db of Object.keys(c.dbs)) {
  const t = c.dbs[db]?.[table];
  if (!t) continue;
  console.log(`${db}.${table}: key ${t.pk.join("|") || "(row hash)"}, ${Object.keys(t.rows).length} rows, columns ${Object.keys(Object.values(t.rows)[0] ?? {}).join(", ")}`);
  const pick = keys.length ? keys : Object.keys(t.rows).slice(0, 3);
  for (const k of pick) console.log(k, JSON.stringify(t.rows[k] ?? "not there").slice(0, 400));
}
