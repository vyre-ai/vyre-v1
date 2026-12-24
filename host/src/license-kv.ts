// A small synchronous key-value file for the license keeper (kernel/src/license/keys.ts KeyValue). Everything secret in it is
// already sealed by the keeper; the file holds sealed boxes, hashes of nothing, and counters. Written whole through a temp file and
// a rename, so a crash leaves the old file or the new one, never half.
import fs from "node:fs";

export function fileKeyValue(file: string): { get(key: string): string | null; set(key: string, value: string): void } {
  const rows = new Map<string, string>();
  if (fs.existsSync(file)) {
    const j: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    if (j !== null && typeof j === "object")
      for (const [k, v] of Object.entries(j as Record<string, unknown>)) if (typeof v === "string") rows.set(k, v);
  }
  return {
    get: (k) => rows.get(k) ?? null,
    set(k, v) {
      rows.set(k, v);
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(rows)), { mode: 0o600 });
      fs.renameSync(tmp, file);
    },
  };
}
