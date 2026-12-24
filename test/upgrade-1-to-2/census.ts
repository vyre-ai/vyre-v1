// Counts and records everything in a stopped Space's data folder, so a before and an after can be compared row by row.
//   node test/upgrade-1-to-2/census.ts <data dir> <out json>
// For every table of modules.db and space.db: the row count and every row (by primary key, or by row hash when a table has none). For events.db: the event count and the hash of each event in order.
// For the blob store and every other file: size and sha-256. Read only: the databases are opened read only and nothing in the folder is written. The output holds sealed values and ids, so it stays on the box.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const [dataDir, out] = process.argv.slice(2);
if (!dataDir || !out) {
  console.error("usage: node test/upgrade-1-to-2/census.ts <data dir> <out json>");
  process.exit(2);
}
type Row = Record<string, unknown>;
const enc = (v: unknown): unknown => (v instanceof Uint8Array ? `b64:${Buffer.from(v).toString("base64")}` : typeof v === "bigint" ? Number(v) : v);
const hash = (s: string): string => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);

function readDb(file: string): Record<string, { count: number; pk: string[]; rows: Record<string, Row> }> {
  const db = new DatabaseSync(file, { readOnly: true });
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>;
  const result: Record<string, { count: number; pk: string[]; rows: Record<string, Row> }> = {};
  for (const { name } of tables) {
    const cols = db.prepare(`PRAGMA table_info("${name}")`).all() as Array<{ name: string; pk: number }>;
    const pk = cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name);
    const rows: Record<string, Row> = {};
    let count = 0;
    for (const r of db.prepare(`SELECT * FROM "${name}"`).iterate() as Iterable<Row>) {
      count++;
      const row: Row = {};
      for (const [k, v] of Object.entries(r)) row[k] = enc(v);
      const key = pk.length ? pk.map((c) => String(row[c])).join("|") : `h:${hash(JSON.stringify(row))}`;
      rows[rows[key] ? `${key}#${count}` : key] = row;
    }
    result[name] = { count, pk, rows };
  }
  db.close();
  return result;
}

const census: Record<string, unknown> = { at: new Date().toISOString(), dir: dataDir, dbs: {}, events: {}, files: {} };
const dbs = census["dbs"] as Record<string, unknown>;
for (const f of ["modules.db", "space.db"]) if (fs.existsSync(path.join(dataDir, f))) dbs[f] = readDb(path.join(dataDir, f));
if (fs.existsSync(path.join(dataDir, "events.db"))) {
  const e = readDb(path.join(dataDir, "events.db"));
  const summary: Record<string, unknown> = {};
  for (const [t, v] of Object.entries(e)) summary[t] = { count: v.count, pk: v.pk, hashes: Object.fromEntries(Object.entries(v.rows).map(([k, r]) => [k, hash(JSON.stringify(r))])) };
  census["events"] = summary;
}
const files = census["files"] as Record<string, unknown>;
const walk = (dir: string): void => {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const rel = path.relative(dataDir, p);
    if (/^(compile-cache|backups)(\/|$)/.test(rel) || /\.db(-wal|-shm)?$/.test(name) || /^vyred\.(pid|json)$/.test(name)) continue;
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p);
    else files[rel] = { bytes: st.size, sha256: crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex") };
  }
};
walk(dataDir);
fs.writeFileSync(out, JSON.stringify(census), { mode: 0o600 });
const tableCount = Object.values(dbs).reduce((n: number, d) => n + Object.keys(d as object).length, 0);
const rowCount = Object.values(dbs).reduce((n: number, d) => n + Object.values(d as Record<string, { count: number }>).reduce((m, t) => m + t.count, 0), 0);
console.log(`census of ${dataDir}: ${tableCount} tables, ${rowCount} rows, ${Object.keys(files).length} other files, events ${Object.values((census["events"] as Record<string, { count: number }>)).reduce((n, t) => n + t.count, 0)} rows -> ${out}`);
