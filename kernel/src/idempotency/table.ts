// The idempotency table in events.db (ARCH 4.2): key -> first result, kept 30 days. Synchronous; it runs inside the db worker next to the log.
import { truncateWal } from "../../../lib/wal.ts";
import type { DatabaseSync } from "node:sqlite";

export const IDEM_TTL_MS = 30 * 24 * 3600 * 1000;
const STARTED_MARK = `"$state":"started"`;

export interface IdemRecord {
  hash: string;
  result: unknown;
}

export class IdempotencyTable {
  private db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
  }

  /** The stored record, or null when absent or older than 30 days. */
  get(key: string, now: number): IdemRecord | null {
    const r = this.db.prepare("SELECT result, at FROM idempotency WHERE key = ?").get(key) as
      | { result: Uint8Array; at: number }
      | undefined;
    if (!r) return null;
    const rec = JSON.parse(new TextDecoder().decode(r.result)) as IdemRecord;
    // a key left started is never released by time: the call may have taken effect, and only a person who looked frees it (K8)
    if ((rec.result as { $state?: unknown } | null)?.$state === "started") return rec;
    return now - r.at > IDEM_TTL_MS ? null : rec;
  }

  /** First writer wins: a second put for a live key is ignored, so two racing callers keep one result. Returns whether this call stored it. */
  put(key: string, principal: string, cap: string, rec: IdemRecord, now: number): boolean {
    this.db
      .prepare("DELETE FROM idempotency WHERE key = ? AND at < ? AND instr(CAST(result AS TEXT), ?) = 0")
      .run(key, now - IDEM_TTL_MS, STARTED_MARK);
    const r = this.db
      .prepare("INSERT OR IGNORE INTO idempotency (key, principal, cap, result, at) VALUES (?, ?, ?, ?, ?)")
      .run(key, principal, cap, new TextEncoder().encode(JSON.stringify(rec)), now);
    return Number(r.changes) === 1;
  }

  /** Replace a stored hold with the finished result of the same input. A finished result is left as it is. */
  settle(key: string, principal: string, cap: string, rec: IdemRecord, now: number): boolean {
    const cur = this.get(key, now);
    const held =
      cur?.result !== null &&
      typeof cur?.result === "object" &&
      (cur.result as { status?: unknown; taskId?: unknown }).status === "held" &&
      typeof (cur.result as { taskId?: unknown }).taskId === "string";
    // a key written before its call began (K8) is replaced by the call's result too
    const started =
      cur?.result !== null && typeof cur?.result === "object" && (cur.result as { $state?: unknown }).$state === "started";
    if (!cur || !(held || started) || cur.hash !== rec.hash) return false;
    const r = this.db
      .prepare("UPDATE idempotency SET principal = ?, cap = ?, result = ?, at = ? WHERE key = ?")
      .run(principal, cap, new TextEncoder().encode(JSON.stringify(rec)), now, key);
    return Number(r.changes) === 1;
  }

  /** The keys left started, however long ago: what a person is asked to look at (the capability, who, and since when). Never the input: only its hash was kept. */
  listStarted(_now: number): Array<{ key: string; principal: string; cap: string; at: number }> {
    const rows = this.db
      .prepare("SELECT key, principal, cap, at FROM idempotency WHERE instr(CAST(result AS TEXT), ?) > 0 ORDER BY at")
      .all(STARTED_MARK) as Array<{ key: string; principal: string; cap: string; at: number }>;
    return rows.map((r) => ({ key: r.key, principal: r.principal, cap: r.cap, at: r.at }));
  }


  /** Free a key that is still `started`: the call failed before it could have taken effect. A finished record is left alone. */
  release(key: string): boolean {
    const r = this.db.prepare("SELECT result FROM idempotency WHERE key = ?").get(key) as { result: Uint8Array } | undefined;
    const cur = r ? (JSON.parse(new TextDecoder().decode(r.result)) as IdemRecord) : null;
    const started =
      cur?.result !== null && typeof cur?.result === "object" && (cur.result as { $state?: unknown }).$state === "started";
    if (!cur || !started) return false;
    return Number(this.db.prepare("DELETE FROM idempotency WHERE key = ?").run(key).changes) === 1;
  }

  /** Delete the kept answers that carry any of these ids at once (erasing an agent: the calls addressed to it, its chats and its routines), and scrub the freed pages. Returns how many rows went. */
  forgetText(needles: readonly string[]): number {
    const list = needles.filter((n) => n.length > 0);
    if (list.length === 0) return 0;
    this.db.exec("PRAGMA secure_delete = ON");
    let n = 0;
    for (const needle of list)
      n += Number(
        this.db
          .prepare("DELETE FROM idempotency WHERE instr(CAST(result AS TEXT), ?) > 0 OR instr(key, ?) > 0")
          .run(needle, needle).changes,
      );
    if (n > 0) {
      truncateWal(this.db);
      this.db.exec("VACUUM");
      truncateWal(this.db);
    }
    return n;
  }

  /** Drop everything older than 30 days; returns how many rows went. */
  purge(now: number): number {
    return Number(
      this.db
        .prepare("DELETE FROM idempotency WHERE at < ? AND instr(CAST(result AS TEXT), ?) = 0")
        .run(now - IDEM_TTL_MS, STARTED_MARK).changes,
    );
  }
}
