// The yeses a person gave to carried words, and the questions still waiting for one (invoke.ts), kept in the database so a restart forgets neither.
// Kept: a digest of who, which action and where the words go, and the names (type:id) of what had been read, each with when. No words.
// A yes ends a day after it was given, name by name: it names things, not who reads that chat or what a file says by then, so it must not stand for good.
import { sha256Hex } from "../../../kernel/src/log/hash.ts";

interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): unknown;
}

export type CarriedYeses = Pick<Map<string, readonly string[]>, "get" | "set" | "delete">;

/** The oldest go first: a forgotten yes is only asked again. */
const MOST = 4000;
const LASTS = 24 * 60 * 60 * 1000;
const TABLE = `CREATE TABLE IF NOT EXISTS host_carried_yes ("at" TEXT PRIMARY KEY, "reads" TEXT NOT NULL)`;

export function carriedYeses(db: () => Db, clock: () => number): CarriedYeses {
  let made = false;
  const open = (): Db => {
    const d = db();
    if (!made) d.run(TABLE);
    made = true;
    return d;
  };
  // one time for each name: a yes to something new must not make the older ones young again
  const kept = (at: string): { made: number; at: Record<string, number> } | undefined => {
    const row = open().all(`SELECT "reads" FROM host_carried_yes WHERE "at" = ?`, sha256Hex(at))[0] as { reads: string } | undefined;
    const got = row === undefined ? undefined : (JSON.parse(row.reads) as { made?: number; at?: Record<string, number> });
    return got?.made !== undefined && got.at !== undefined && clock() - got.made < LASTS ? { made: got.made, at: got.at } : undefined;
  };
  const young = (times: Record<string, number> | undefined): Array<[string, number]> => Object.entries(times ?? {}).filter(([, t]) => clock() - t < LASTS);
  const store: CarriedYeses = {
    get(at) {
      const got = kept(at);
      return got === undefined ? undefined : young(got.at).map(([name]) => name);
    },
    set(at, reads) {
      const d = open();
      const old = new Map(young(kept(at)?.at));
      const times = Object.fromEntries(reads.map((name) => [name, old.get(name) ?? clock()]));
      d.run(`INSERT OR REPLACE INTO host_carried_yes ("at", "reads") VALUES (?, ?)`, sha256Hex(at), JSON.stringify({ made: clock(), at: times }));
      d.run(`DELETE FROM host_carried_yes WHERE rowid IN (SELECT rowid FROM host_carried_yes ORDER BY rowid DESC LIMIT -1 OFFSET ${MOST})`);
      return store as Map<string, readonly string[]>;
    },
    delete(at) {
      open().run(`DELETE FROM host_carried_yes WHERE "at" = ?`, sha256Hex(at));
      return true;
    },
  };
  return store;
}
