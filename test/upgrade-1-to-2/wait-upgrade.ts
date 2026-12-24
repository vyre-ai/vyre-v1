// Waits until the data steps of an upgrade have written their marks, and says how long they took after the server was healthy.
//   node test/upgrade-1-to-2/wait-upgrade.ts <data dir> [seconds to wait, default 600]
// Reads modules.db read only. Exit 0 when both marks are there, 1 when the time ran out.
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const [dataDir, limit] = process.argv.slice(2);
if (!dataDir) {
  console.error("usage: node test/upgrade-1-to-2/wait-upgrade.ts <data dir> [seconds]");
  process.exit(2);
}
const keys = ["upgrade2:assign-project", "upgrade2:settle-replies"];
const t0 = Date.now();
const deadline = t0 + Number(limit ?? 600) * 1000;
for (;;) {
  const db = new DatabaseSync(path.join(dataDir, "modules.db"), { readOnly: true });
  let have: string[] = [];
  try {
    have = (db.prepare(`SELECT "key" FROM host_passes WHERE "key" LIKE 'upgrade2:%'`).all() as Array<{ key: string }>).map((r) => r.key);
  } catch (e) {
    if (!(e instanceof Error && /no such table/.test(e.message))) throw e;
  }
  db.close();
  if (keys.every((k) => have.includes(k))) {
    console.log(`both data steps are done ${((Date.now() - t0) / 1000).toFixed(1)} s after the wait began`);
    process.exit(0);
  }
  if (Date.now() > deadline) {
    console.log(`the data steps were not done after ${limit ?? 600} s (marks: ${have.join(", ") || "none"})`);
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, 500));
}
