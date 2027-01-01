// Which patches for a model slip still fire (ticket 746). Give it a server log store: node scripts/crutches.mjs path/to/logs.db
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { CRUTCHES } from "../lib/crutches.ts";

/** Adds up every "model slips patched" row of a log store. */
export function tally(file) {
  const sum = Object.fromEntries(Object.keys(CRUTCHES).map((id) => [id, 0]));
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    for (const row of db.prepare("SELECT attrs FROM logs WHERE msg = ?").all("model slips patched"))
      for (const [id, n] of Object.entries(JSON.parse(row.attrs ?? "{}"))) if (id in sum) sum[id] += Number(n);
  } finally {
    db.close();
  }
  return sum;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file) throw new Error("say where the log store is: node scripts/crutches.mjs path/to/logs.db");
  for (const [id, n] of Object.entries(tally(file))) console.log(`${String(n).padStart(6)}  ${id}: ${CRUTCHES[id]}`);
}
