// Which record a repeat key made, and for whom (lib/own-key.ts). The id is written down before the record is made: a stop in between leaves an id with no record, and the repeat makes that one, so there is never a second.
import type { Tx } from "../../../kernel/src/store/projection.ts";
import { mintRecordId } from "../ids.ts";

const TABLES = [
  "CREATE TABLE IF NOT EXISTS records_repeat_key (key TEXT PRIMARY KEY, id TEXT NOT NULL, at INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS records_repeat_key__at ON records_repeat_key (at)",
];
/** As long as the server keeps every other answer for a repeat. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

export interface RepeatKeys {
  /** The id this key stands for, the same one each time. */
  idFor(key: string): string;
  /** Its record was deleted since: the key stands for a new one. */
  renew(key: string): string;
  /** One at a time for each key, so two at once make one record. */
  alone<T>(key: string, run: () => Promise<T>): Promise<T>;
}

export function repeatKeys(tx: Tx, now: () => number): RepeatKeys {
  let ready = false;
  const running = new Map<string, Promise<unknown>>();
  const open = (): void => {
    if (ready) return;
    for (const sql of TABLES) tx.exec(sql);
    ready = true;
  };
  const renew = (key: string): string => {
    open();
    const id = mintRecordId();
    tx.run("INSERT INTO records_repeat_key (key, id, at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET id = excluded.id, at = excluded.at", key, id, now());
    return id;
  };
  return {
    renew,
    idFor(key) {
      open();
      tx.run("DELETE FROM records_repeat_key WHERE at < ?", now() - KEEP_MS);
      return tx.get<{ id: string }>("SELECT id FROM records_repeat_key WHERE key = ?", key)?.id ?? renew(key);
    },
    async alone(key, run) {
      while (running.has(key)) await running.get(key);
      const mine = run();
      const done = mine.then(() => running.delete(key), () => running.delete(key));
      running.set(key, done);
      return mine;
    },
  };
}
