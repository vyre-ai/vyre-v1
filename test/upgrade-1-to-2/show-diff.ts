// Shows which rows of one table changed between two censuses, column by column, so a change the compare did not expect can be read.
//   node test/upgrade-1-to-2/show-diff.ts <before.json> <after.json> <table> [column ...]
import fs from "node:fs";

const [beforeFile, afterFile, table, ...cols] = process.argv.slice(2);
if (!beforeFile || !afterFile || !table) {
  console.error("usage: node test/upgrade-1-to-2/show-diff.ts <before.json> <after.json> <table> [column ...]");
  process.exit(2);
}
type Row = Record<string, unknown>;
type Census = { dbs: Record<string, Record<string, { rows: Record<string, Row> }>> };
const b = JSON.parse(fs.readFileSync(beforeFile, "utf8")) as Census;
const a = JSON.parse(fs.readFileSync(afterFile, "utf8")) as Census;
for (const db of Object.keys(b.dbs)) {
  const bt = b.dbs[db]?.[table];
  const at = a.dbs[db]?.[table];
  if (!bt || !at) continue;
  for (const [key, brow] of Object.entries(bt.rows)) {
    const arow = at.rows[key];
    if (!arow) continue;
    const diffs = Object.keys(brow).filter((c) => JSON.stringify(brow[c]) !== JSON.stringify(arow[c] ?? null) && (cols.length === 0 || cols.includes(c)));
    if (diffs.length) console.log(key, diffs.map((c) => `${c}: ${JSON.stringify(brow[c])} -> ${JSON.stringify(arow[c])}`).join(" | "), `| kind=${String(arow["kind"])} listed=${String(arow["listed"])} foldedInto=${String(arow["foldedInto"])}`);
  }
}
