// The last rows of a daemon's own log (logs.db), read-only, for a test that fails and keeps what the server said last. Lives in the testkit because only it (and the server) may open a database.
import { DatabaseSync } from "node:sqlite";

/** The last `limit` rows of `<spaceDir>/logs.db`, oldest first, each as one JSON line; throws when the file cannot be read. */
export function daemonLogTail(spaceDir: string, limit = 50): string[] {
  const db = new DatabaseSync(`${spaceDir}/logs.db`, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout = 3000");
    const rows = db
      .prepare(
        "SELECT at, level, actor, cap, result, substr(msg, 1, 160) AS msg, substr(attrs, 1, 300) AS attrs FROM logs ORDER BY at DESC LIMIT ?",
      )
      .all(limit) as Array<Record<string, unknown>>;
    return rows.reverse().map((r) => JSON.stringify(r));
  } finally {
    db.close();
  }
}
