// The license service's storage: one SQLite file. Codes are kept only as a hash, so a copy of the database is not a list of
// working codes. Every statement takes its values as parameters.
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface LicenseRow {
  id: string;
  codeHash: string;
  customer: string;
  seats: number;
  features: string[];
  /** The Space key this license is bound to, null until first activation. */
  spaceKey: string | null;
  revokedAt: number | null;
  createdAt: number;
}

export interface Store {
  insert(row: Omit<LicenseRow, "spaceKey" | "revokedAt">): void;
  byCodeHash(hash: string): LicenseRow | null;
  byId(id: string): LicenseRow | null;
  bind(id: string, spaceKey: string | null): void;
  revoke(id: string, at: number): void;
  /** What Vyre may see of a use: the key, the seat count and the version. Nothing else is ever recorded. */
  noteUse(u: { licenseId: string; at: number; seats: number; version: string }): void;
  list(): LicenseRow[];
  /** A consistent copy of the database as file bytes, safe to take while the service runs. */
  snapshot(): Buffer;
  close(): void;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS licenses (
  id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  customer TEXT NOT NULL,
  seats INTEGER NOT NULL,
  features TEXT NOT NULL,
  space_key TEXT,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS uses (
  license_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  seats INTEGER NOT NULL,
  version TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS uses_by_license ON uses (license_id, at);
`;

type Raw = Record<string, unknown>;
const toRow = (r: Raw): LicenseRow => ({
  id: String(r["id"]),
  codeHash: String(r["code_hash"]),
  customer: String(r["customer"]),
  seats: Number(r["seats"]),
  features: JSON.parse(String(r["features"])) as string[],
  spaceKey: r["space_key"] === null ? null : String(r["space_key"]),
  revokedAt: r["revoked_at"] === null ? null : Number(r["revoked_at"]),
  createdAt: Number(r["created_at"]),
});

/** True when the file is a whole SQLite database with this service's tables. */
function isLicenseDatabase(path: string): boolean {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(path);
    const check = db.prepare("PRAGMA integrity_check").get() as Raw | undefined;
    const tables = db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('licenses', 'uses')").get() as Raw | undefined;
    return check?.["integrity_check"] === "ok" && tables?.["n"] === 2;
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

/**
 * Run before the database is opened. A file at `<path>.restore` takes the place of the database, which is kept beside it as
 * `<path>.replaced-<time>`. A file that is not a license database is renamed to `.rejected` and nothing else changes.
 */
export function applyRestore(path: string, now: number, log: (line: string) => void): void {
  const incoming = `${path}.restore`;
  if (!existsSync(incoming)) return;
  if (!isLicenseDatabase(incoming)) {
    renameSync(incoming, `${incoming}.rejected`);
    log("the restore file is not a license database; it was renamed to .rejected and the database is unchanged");
    return;
  }
  const aside = `${path}.replaced-${now}`;
  // The write-ahead log moves with its database: left in place it would be applied to the restored one.
  for (const suffix of ["", "-wal", "-shm"]) if (existsSync(path + suffix)) renameSync(path + suffix, aside + suffix);
  renameSync(incoming, path);
  log(`the database was restored from the restore file; what was there before is kept with the ending .replaced-${now}`);
}

export function openStore(path: string): Store {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec(SCHEMA);
  const one = (sql: string, ...args: string[]): LicenseRow | null => {
    const r = db.prepare(sql).get(...args) as Raw | undefined;
    return r ? toRow(r) : null;
  };
  return {
    insert: (r) =>
      void db
        .prepare("INSERT INTO licenses (id, code_hash, customer, seats, features, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(r.id, r.codeHash, r.customer, r.seats, JSON.stringify(r.features), r.createdAt),
    byCodeHash: (h) => one("SELECT * FROM licenses WHERE code_hash = ?", h),
    byId: (id) => one("SELECT * FROM licenses WHERE id = ?", id),
    bind: (id, key) => void db.prepare("UPDATE licenses SET space_key = ? WHERE id = ?").run(key, id),
    revoke: (id, at) => void db.prepare("UPDATE licenses SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(at, id),
    noteUse: (u) => void db.prepare("INSERT INTO uses (license_id, at, seats, version) VALUES (?, ?, ?, ?)").run(u.licenseId, u.at, u.seats, u.version),
    list: () => (db.prepare("SELECT * FROM licenses ORDER BY created_at").all() as Raw[]).map(toRow),
    snapshot() {
      const dir = mkdtempSync(join(tmpdir(), "vyre-license-"));
      try {
        const file = join(dir, "copy.sqlite");
        db.prepare("VACUUM INTO ?").run(file);
        return readFileSync(file);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    close: () => db.close(),
  };
}
