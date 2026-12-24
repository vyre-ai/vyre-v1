// sync.pull (ARCH 5.3): the changes after a cursor, already filtered for this person and device class, with `hide` for rows that left the person's view.
//
// The server remembers per (person, device) which rows that device holds (`sync_seen_rows`), because "row became visible" (send everything) and "row stopped being visible" (send hide)
// cannot be told apart from the change alone. A mark carries the seq of the change that set it and the state before it: a pull from cursor C reads a mark newer than C as unacknowledged and uses the
// state before it. The same request therefore always gets the same answer, and a response that never arrived does not leave the device without a row the server believes it has.
import type { Tx } from "../../../../kernel/src/store/projection.ts";
import type { NewEvent } from "../../../../kernel/src/log/types.ts";
import { DEFAULT_PULL_LIMIT, MAX_PULL_LIMIT } from "../../protocol.ts";
import type { Change, FieldVal, Hide, PullReq, PullRes } from "../../protocol.ts";
import type { Catalog } from "./catalog.ts";
import type { Cell, Cells } from "./fold.ts";
import { purgeIfNarrowed } from "./classify.ts";
import { MemberFloor, ScopeCache, Viewer, Window } from "./scope.ts";
import type { RowRec, Who } from "./scope.ts";

export interface PullDeps {
  db: Tx;
  catalog: Catalog;
  cache: ScopeCache;
  now(): number;
  /** The server's hybrid clock, text form. */
  hlc(): string;
  /** Rank of the label ceiling for phones (setting sync.phone_label_ceiling). */
  phoneCeiling(): number;
  /** True when the person starred or follows the row (a phone keeps those whatever their age). */
  keep(person: string, entity: string, id: string): boolean;
  /** Append one event to the log (the sync.changes projection folds it in the same transaction). Without it a pull cannot ask for a rescan when access changed. */
  append?(ev: NewEvent): { seq: number };
  /** The same for many events at once, a commit per group of them rather than per event (a rescan of a big Space asks for every row). Used when present. */
  appendMany?(evs: readonly NewEvent[]): void;
}

interface ChangeRec {
  seq: number;
  entity: string;
  id: string;
  op: "upsert" | "patch" | "delete" | "rescan";
  fields: string;
}

/**
 * Has the host revoked this device? `sync.epoch.bump` with reason device_revoked writes the device's own epoch row (purge/server.ts); the row stays, so a revoked device is refused
 * whatever epoch it says it holds (the epoch a client presents is the client's word). A device that comes back is a new device with a new id. The table exists once a bump has run.
 */
const DEVICE_EPOCH_DDL =
  "CREATE TABLE IF NOT EXISTS sync_device_epoch (person TEXT NOT NULL, device TEXT NOT NULL, epoch INTEGER NOT NULL, PRIMARY KEY (person, device)) WITHOUT ROWID";
const ready = new WeakSet<object>();
/** The table is made once per handle (the same statement the purge server runs), so a read never fails for want of it and never pays for a failed prepare. */
function ensureDeviceEpoch(db: Tx): void {
  if (ready.has(db)) return;
  db.exec(DEVICE_EPOCH_DDL);
  ready.add(db);
}

/** The access stamp each device's held rows were last checked under (ScopeCache.stamp). Made on first use, like the epoch table. */
const STAMP_DDL =
  "CREATE TABLE IF NOT EXISTS sync_scope_stamp (person TEXT NOT NULL, device TEXT NOT NULL, stamp TEXT NOT NULL, PRIMARY KEY (person, device)) WITHOUT ROWID";
const stampReady = new WeakSet<object>();
/**
 * ScopeCache.stamp names the access state with counters of this process (the snapshot's number and its epoch), so a start gave every device a stamp unlike the one it was checked under and every
 * device rescanned every row from nothing (on a firm's 275,000 rows, 36 s of work across the first minutes of every update). The stored stamp is a generation number kept per person instead: it moves
 * when the process's own stamp moves, and a start takes the number the last process left as its baseline. Access only changes in a running process, so a stop and start changes nothing a device holds.
 */
const GEN_DDL =
  "CREATE TABLE IF NOT EXISTS sync_scope_gen (person TEXT PRIMARY KEY, gen INTEGER NOT NULL) WITHOUT ROWID";
const gens = new WeakMap<object, Map<string, { local: string; gen: number }>>();
function generation(d: PullDeps, db: Tx, person: string, local: string): number {
  let per = gens.get(d.cache);
  if (!per) gens.set(d.cache, (per = new Map()));
  const had = per.get(person);
  if (had && had.local === local) return had.gen;
  const stored = db.get<{ gen: number }>("SELECT gen FROM sync_scope_gen WHERE person = ?", person)?.gen;
  const gen = had ? had.gen + 1 : (stored ?? 0);
  per.set(person, { local, gen });
  if (stored !== gen)
    db.run(
      "INSERT INTO sync_scope_gen (person, gen) VALUES (?, ?) ON CONFLICT(person) DO UPDATE SET gen = excluded.gen",
      person,
      gen,
    );
  return gen;
}
/** Where an access rescan of one device stands: the stamp it is for and the last row (entity, id) it has looked at. A rescan of a big Space is done in slices across pulls. */
const SCAN_DDL =
  "CREATE TABLE IF NOT EXISTS sync_scope_scan (person TEXT NOT NULL, device TEXT NOT NULL, stamp TEXT NOT NULL, ent TEXT NOT NULL, rid TEXT NOT NULL, back_ent TEXT, back_rid TEXT, began TEXT, PRIMARY KEY (person, device)) WITHOUT ROWID";
// What a pull may spend is counted in the CPU time of the thread that runs it, not in wall time: a loaded machine (a busy CI runner, another process) then gives the same answer as an idle one, so a
// small Space is always answered whole and a big one is cut at the same place every time. Where the runtime has no per-thread clock, wall time stands in.
const threadCpu = (
  process as unknown as { threadCpuUsage?: () => { user: number; system: number } }
).threadCpuUsage?.bind(process);
const cpuMs = (): number => {
  if (!threadCpu) return performance.now();
  const u = threadCpu();
  return (u.user + u.system) / 1000;
};
/**
 * One slice of an access rescan: at most this much CPU (the rows' own work) and at most SCAN_ASK_MAX rows asked for. A slice of 25 ms and 175 asks, and the pull that follows it (which folds those
 * 175 hides or sends into its answer), is about 80 ms of CPU in all on the machine measured (Larkin-shaped rows of 40 fields), inside the 100 ms a pull is held to; 175 is also what 12,000 revoked
 * rows need to be all hidden in 81 pulls (about 2.3 s), the bound the revoke test holds it to.
 */
const SCAN_SLICE_MS = 25;
/** Rows of the table's order read at a time by the not-held pass of the rescan. */
const SCAN_WINDOW = 300;
const SCAN_ASK_MAX = 175;
/** The feed read of one pull stops after this much CPU and says there is more: a pull of the largest page (5,000 rows) otherwise holds the loop for as long as its rows take. A pull of a few hundred rows (golden's, a small Space) is under it, so it is whole. */
const PULL_CPU_MS = 120;
function ensureStamp(db: Tx): void {
  if (stampReady.has(db)) return;
  db.exec(STAMP_DDL);
  db.exec(SCAN_DDL);
  db.exec(GEN_DDL);
  // a table made by an earlier build of this change has no place to come back to: add it
  for (const c of ["back_ent", "back_rid", "began"]) {
    try {
      db.exec(`ALTER TABLE sync_scope_scan ADD COLUMN ${c} TEXT`);
    } catch {
      /* there already */
    }
  }
  stampReady.add(db);
}

export function deviceRevoked(db: Tx, person: string, device: string): boolean {
  ensureDeviceEpoch(db);
  return (
    db.get<{ epoch: number }>("SELECT epoch FROM sync_device_epoch WHERE person = ? AND device = ?", person, device) !==
    undefined
  );
}

/** The epoch a device must present: its person's, or its own if that is higher. */
export function deviceEpochOf(db: Tx, person: string, device: string): number {
  ensureDeviceEpoch(db);
  const own =
    db.get<{ epoch: number }>("SELECT epoch FROM sync_device_epoch WHERE person = ? AND device = ?", person, device)
      ?.epoch ?? 0;
  return Math.max(epochOf(db, person), own);
}

/** The person's current sync epoch (a lower epoch on a device means that device must purge). */
export function epochOf(db: Tx, person: string): number {
  return db.get<{ epoch: number }>("SELECT epoch FROM sync_epoch WHERE person = ?", person)?.epoch ?? 0;
}

export function headSeq(db: Tx): number {
  return db.get<{ s: number | null }>("SELECT max(seq) AS s FROM sync_changes")?.s ?? 0;
}

/** Per-request view of the device's seen marks. `holds` is the state at the point the scan has reached; `base` is the state at the request cursor. */
export class Seen {
  private m = new Map<string, { base: boolean; cur: boolean; at: number; dirty: boolean }>();
  private readonly db: Tx;
  private readonly who: Who;
  private readonly cursor: number;
  constructor(db: Tx, who: Who, cursor: number) {
    this.db = db;
    this.who = who;
    this.cursor = cursor;
  }
  private entry(entity: string, id: string): { base: boolean; cur: boolean; at: number; dirty: boolean } {
    const k = `${entity}\0${id}`;
    let e = this.m.get(k);
    if (!e) {
      const r = this.db.get<{ vis: number; prev_vis: number; at_seq: number }>(
        "SELECT vis, prev_vis, at_seq FROM sync_seen_rows WHERE person = ? AND device = ? AND entity = ? AND id = ?",
        this.who.person,
        this.who.device,
        entity,
        id,
      );
      const eff = r ? (r.at_seq > this.cursor ? r.prev_vis === 1 : r.vis === 1) : false;
      e = { base: eff, cur: eff, at: r?.at_seq ?? 0, dirty: false };
      this.m.set(k, e);
    }
    return e;
  }
  holds(entity: string, id: string): boolean {
    return this.entry(entity, id).cur;
  }
  set(entity: string, id: string, vis: boolean, seq: number): void {
    const e = this.entry(entity, id);
    e.cur = vis;
    e.at = seq;
    e.dirty = true;
  }
  flush(): void {
    for (const [k, e] of this.m) {
      if (!e.dirty) continue;
      const [entity, id] = k.split("\0") as [string, string];
      this.db.run(
        `INSERT INTO sync_seen_rows (person, device, entity, id, vis, prev_vis, at_seq) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(person, device, entity, id) DO UPDATE SET vis = excluded.vis, prev_vis = excluded.prev_vis, at_seq = excluded.at_seq`,
        this.who.person,
        this.who.device,
        entity,
        id,
        e.cur ? 1 : 0,
        e.base ? 1 : 0,
        e.at,
      );
    }
  }
}

const wire = (c: Cell): FieldVal => ({ v: c.v, hlc: c.hlc, actor: c.actor, ...(c.enc ? { enc: c.enc } : {}) });
export const wireFields = (cells: Record<string, Cell>): Record<string, FieldVal> => {
  const out: Record<string, FieldVal> = {};
  for (const [k, c] of Object.entries(cells)) out[k] = wire(c);
  return out;
};

type Emission =
  | { kind: "change"; row: string; terminal: boolean; change: Change }
  | { kind: "hide"; row: string; terminal: true; hide: Hide };

/** Keep only what the device needs to end in the right state: a later upsert replaces an earlier hide or delete of the same row, and a hide or delete replaces earlier changes to it. */
function settle(list: Emission[]): { changes: Change[]; hide: Hide[] } {
  const lastTerminal = new Map<string, number>();
  const lastLive = new Map<string, number>();
  list.forEach((e, i) => {
    (e.terminal ? lastTerminal : lastLive).set(e.row, i);
  });
  const changes: Change[] = [],
    hide: Hide[] = [];
  list.forEach((e, i) => {
    const lt = lastTerminal.get(e.row) ?? -1,
      ll = lastLive.get(e.row) ?? -1;
    if (e.terminal ? i !== lt || ll > lt : i < lt) return;
    if (e.kind === "hide") hide.push(e.hide);
    else changes.push(e.change);
  });
  changes.sort((a, b) => a.seq - b.seq);
  return { changes, hide };
}

/**
 * Access can change without any row changing: a grant revoked or narrowed, a share expiring, a label raised, a share given. The change feed says nothing then, so whenever the access state a device
 * was last checked under has changed (ScopeCache.stamp), the rows it holds that the person can no longer see, and the rows it does not hold that the person can now see, are asked for again with a
 * `sync.row_rescan` event each (the same event reindexScope writes). The scan that follows then hides the first kind and sends the second, and because the events are in the log, a pull whose
 * response never arrived is answered the same way. The event names the row and nothing else, and is private to the server (no reader of the log sees it); who is told what is still decided
 * per person by the scan. The stamp is stored once the events are written. Runs before the scan, outside its transaction.
 */
function rescanChanged(
  d: PullDeps,
  who: Who,
  viewer: Viewer,
  window: Window,
  cursor: number,
  trace: string,
  onScope?: (entity: string, rows: number) => void,
): boolean {
  const db = d.db;
  ensureStamp(db);
  // the access state plus the person's chat starts: a start that moves is a change of what they may read, though no grant changed
  const stamp = `g${generation(d, db, who.person, d.cache.stamp(who.person, d.now()))}|${new MemberFloor(db).stamp(who.person)}`;
  const had = db.get<{ stamp: string }>(
    "SELECT stamp FROM sync_scope_stamp WHERE person = ? AND device = ?",
    who.person,
    who.device,
  )?.stamp;
  let scan = db.get<{
    stamp: string;
    ent: string;
    rid: string;
    back_ent: string | null;
    back_rid: string | null;
    began: string | null;
  }>(
    "SELECT stamp, ent, rid, back_ent, back_rid, began FROM sync_scope_scan WHERE person = ? AND device = ?",
    who.person,
    who.device,
  );
  if (!d.append) return false;
  if (!scan) {
    if (had === stamp) return false;
    if (had === undefined) {
      // a device the server has not checked yet holds nothing it has not been sent by the feed: record the stamp and let the scan do the work
      db.run(
        "INSERT INTO sync_scope_stamp (person, device, stamp) VALUES (?, ?, ?) ON CONFLICT(person, device) DO UPDATE SET stamp = excluded.stamp",
        who.person,
        who.device,
        stamp,
      );
      return false;
    }
    scan = { stamp, ent: "h:", rid: "", back_ent: null, back_rid: null, began: stamp };
  }
  const sees = (row: RowRec): boolean => {
    const cfg = d.catalog.get(row.entity);
    const mode = cfg.profile[who.deviceClass];
    return (
      mode !== "none" &&
      viewer.visible(viewer.scope(cfg), row, JSON.parse(row.fields) as Cells) &&
      window.holds(cfg, mode, row)
    );
  };
  const asked = new Map<string, number>();
  let queued: NewEvent[] = [];
  const flush = (): void => {
    if (!queued.length) return;
    const batch = queued;
    queued = [];
    if (d.appendMany) d.appendMany(batch);
    else for (const ev of batch) d.append!(ev);
  };
  const ask = (entity: string, id: string): void => {
    queued.push({
      type: "sync.row_rescan",
      sv: 1,
      trace_id: trace,
      actor: "svc_host",
      vis: "private",
      payload: { entity, id },
    });
    asked.set(entity, (asked.get(entity) ?? 0) + 1);
    if (queued.length >= 5000) flush();
  };
  // The scan goes through the rows in (entity, id) order, at most SCAN_SLICE_MS of work a call, and keeps its place: on a Space of hundreds of thousands of rows one pass held the event loop for
  // seconds, and every commit with an access change started another. `eff` is what the device is taken to hold at this cursor (a mark newer than the cursor is not acknowledged yet).
  // A change of the access state while a scan runs is looked at by the next scan, started when this one ends.
  // Two passes, in this order: first the rows the device holds (a revoke must hide them at once, and a person who holds a few rows sees it in the first pull), then the rows it does not hold (a share
  // given sends them; a slow arrival there costs a wait, not a leak). The place is kept as the pass and the last (entity, id) it looked at.
  const t0 = cpuMs();
  let phase: "h" | "m" = scan.ent.startsWith("m:") ? "m" : "h",
    ent = scan.ent.slice(2),
    rid = scan.rid,
    backEnt = scan.back_ent,
    backRid = scan.back_rid,
    done = false;
  // The access state moved while a scan of the not-held rows was under way: what a person may no longer see is among the rows the device HOLDS, which that scan has finished with. Go back to them
  // first, under the new state, and come back to the place left in the other rows afterwards. (A scan still in the held pass is not restarted: it checks every held row against the access of the moment
  // it reaches it, and the scan the end of it asks for covers the rows it had passed. Restarting it at every change would never end on a device that holds a great many rows while access keeps moving.)
  // `began` is the access state the scan was started under, and it is the one stored when the scan ends: the rows the other pass judged before the change (a share given since may have opened some
  // of them, and the feed says nothing of that) are looked at by one more scan, which the stored stamp now differing from the current one starts.
  const began = scan.began ?? scan.stamp;
  if (scan.stamp !== stamp && phase === "m") {
    backEnt ??= ent;
    backRid ??= rid;
    phase = "h";
    ent = "";
    rid = "";
    scan.stamp = stamp;
  }
  const COLS = "r.entity, r.id, r.owner_id, r.label, r.deleted, r.enc, r.vis, r.seq, r.updated_at, r.fields";
  const EVIS = "(CASE WHEN s.at_seq > ? THEN s.prev_vis ELSE s.vis END)";
  for (;;) {
    // The rows the device does not hold are found among a short window of the table's own order, not by one statement over all of it: a device that holds nearly every row has almost no row that
    // qualifies, so LIMIT 100 never ended the walk and one statement read all of sync_rows (1.2 s to 5.2 s on a firm's 275,000 rows, 188 s of a 300 s profile). The window is a cheap range of the key; the
    // device's own rows are looked at only for the rows in it.
    let windowEnd: { entity: string; id: string } | null = null;
    let windowFull = false;
    let rows: RowRec[];
    if (phase === "h") {
      rows = db.all<RowRec>(
        `SELECT ${COLS} FROM sync_seen_rows s JOIN sync_rows r ON r.entity = s.entity AND r.id = s.id
              WHERE s.person = ? AND s.device = ? AND r.deleted = 0 AND ${EVIS} = 1 AND (s.entity > ? OR (s.entity = ? AND s.id > ?))
              ORDER BY s.entity, s.id LIMIT 100`,
        who.person,
        who.device,
        cursor,
        ent,
        ent,
        rid,
      );
    } else {
      // the window's keys, the device's marks over the same range of the key (one range read, in key order), and the rows of the window it does not hold: merged here, so no row of the window costs a lookup
      const win = db.all<{ entity: string; id: string; deleted: number }>(
        "SELECT entity, id, deleted FROM sync_rows WHERE (entity, id) > (?, ?) ORDER BY entity, id LIMIT ?",
        ent,
        rid,
        SCAN_WINDOW,
      );
      if (win.length) {
        windowEnd = win[win.length - 1]!;
        windowFull = win.length === SCAN_WINDOW;
        const marks = new Map<string, number>();
        for (const m of db.all<{ entity: string; id: string; v: number }>(
          `SELECT entity, id, ${EVIS.replace(/s\./g, "")} AS v FROM sync_seen_rows
            WHERE person = ? AND device = ? AND (entity, id) > (?, ?) AND (entity, id) <= (?, ?)`,
          cursor,
          who.person,
          who.device,
          ent,
          rid,
          windowEnd.entity,
          windowEnd.id,
        ))
          marks.set(`${m.entity}\0${m.id}`, m.v);
        rows = [];
        for (const w of win) {
          if (w.deleted !== 0 || (marks.get(`${w.entity}\0${w.id}`) ?? 0) !== 0) continue;
          const r = db.get<RowRec>(
            `SELECT ${COLS.replace(/r\./g, "")} FROM sync_rows WHERE entity = ? AND id = ?`,
            w.entity,
            w.id,
          );
          if (r) rows.push(r);
          if (rows.length >= 100) break;
        }
      } else rows = [];
    }
    let full = false;
    for (const row of rows) {
      if ((phase === "h") !== sees(row)) ask(row.entity, row.id);
      ent = row.entity;
      rid = row.id;
      // each row asked for is an event the log writes and the feed folds: a slice asks for at most this many; the clock is read per row, so a large row cannot carry a slice past its time
      if (queued.length >= SCAN_ASK_MAX || cpuMs() - t0 >= SCAN_SLICE_MS) {
        full = true;
        break;
      }
    }
    if (full) break;
    // the rows of the window are all looked at: the place is the window's end (a window with no qualifying row is passed over, not read again)
    if (phase === "m" && rows.length < 100 && windowEnd) {
      ent = windowEnd.entity;
      rid = windowEnd.id;
    }
    const more = phase === "h" ? rows.length >= 100 : rows.length >= 100 || windowFull;
    if (!more) {
      if (phase === "m") {
        done = true;
        break;
      }
      phase = "m";
      ent = backEnt ?? "";
      rid = backRid ?? "";
      backEnt = null;
      backRid = null;
    }
    if (cpuMs() - t0 >= SCAN_SLICE_MS) break;
  }
  flush();
  // the caller announces the range change (sync.scope_changed, on the request's own trace, private): ids and counts only
  for (const [entity, rows] of [...asked].sort(([x], [y]) => (x < y ? -1 : 1))) onScope?.(entity, rows);
  if (!done) {
    db.run(
      "INSERT INTO sync_scope_scan (person, device, stamp, ent, rid, back_ent, back_rid, began) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(person, device) DO UPDATE SET stamp = excluded.stamp, ent = excluded.ent, rid = excluded.rid, back_ent = excluded.back_ent, back_rid = excluded.back_rid, began = excluded.began",
      who.person,
      who.device,
      scan.stamp,
      `${phase}:${ent}`,
      rid,
      backEnt,
      backRid,
      began,
    );
    return true;
  }
  db.run(
    "INSERT INTO sync_scope_stamp (person, device, stamp) VALUES (?, ?, ?) ON CONFLICT(person, device) DO UPDATE SET stamp = excluded.stamp",
    who.person,
    who.device,
    began,
  );
  db.run("DELETE FROM sync_scope_scan WHERE person = ? AND device = ?", who.person, who.device);
  return began !== stamp;
}

export function pullChanges(
  d: PullDeps,
  who: Who,
  req: PullReq,
  trace = "0".repeat(32),
  onScope?: (entity: string, rows: number) => void,
  /** Stop once the changes taken weigh this many bytes of JSON (the one that crosses it is kept, so a single big change still goes through). The live hub sets it so a frame fits the relay. */
  maxBytes?: number,
): PullRes {
  const db = d.db;
  const epoch = deviceEpochOf(db, who.person, who.device);
  const serverHlc = d.hlc();
  // a revoked device gets no rows whatever epoch it presents; a device behind its epoch is told to purge
  if (deviceRevoked(db, who.person, who.device) || req.epoch < epoch)
    return { epoch, changes: [], hide: [], next: req.cursor, more: false, serverHlc, reset: "purge" };
  const limit = Math.min(Math.max(req.limit ?? DEFAULT_PULL_LIMIT, 1), MAX_PULL_LIMIT);
  const cursor = req.cursor;
  const excluded = d.catalog.excluded(who.deviceClass);
  const where: string[] = ["seq > ?"];
  const args: (string | number)[] = [cursor];
  if (req.entities) {
    const want = req.entities.filter((e) => !excluded.includes(e));
    if (!want.length) return { epoch, changes: [], hide: [], next: cursor, more: false, serverHlc };
    where.push(`entity IN (${want.map(() => "?").join(", ")})`);
    args.push(...want);
  } else if (excluded.length) {
    where.push(`entity NOT IN (${excluded.map(() => "?").join(", ")})`);
    args.push(...excluded);
  }
  const now = d.now();
  const viewer = new Viewer({ cache: d.cache, who, now, phoneCeiling: d.phoneCeiling(), floor: new MemberFloor(db) });
  const window = new Window(db, now, (entity, id) => d.keep(who.person, entity, id));
  // a field this device cached and may no longer hold is not removed by any patch: purge it and let it resnapshot, before any data goes back
  if (purgeIfNarrowed(d, who, viewer))
    return {
      epoch: deviceEpochOf(db, who.person, who.device),
      changes: [],
      hide: [],
      next: req.cursor,
      more: false,
      serverHlc,
      reset: "purge",
    };
  const scanning = rescanChanged(d, who, viewer, window, cursor, trace, onScope);
  const cpu0 = cpuMs();
  const scanLimit = limit * 4;
  const scan = db.all<ChangeRec>(
    `SELECT seq, entity, id, op, fields FROM sync_changes WHERE ${where.join(" AND ")} ORDER BY seq LIMIT ${scanLimit}`,
    ...args,
  );

  const seen = new Seen(db, who, cursor);
  const rows = new Map<string, { row: RowRec; cells: Cells } | null>();
  const load = (entity: string, id: string): { row: RowRec; cells: Cells } | null => {
    const k = `${entity}\0${id}`;
    let r = rows.get(k);
    if (r === undefined) {
      const row = db.get<RowRec>(
        "SELECT entity, id, owner_id, label, deleted, enc, vis, seq, updated_at, fields FROM sync_rows WHERE entity = ? AND id = ?",
        entity,
        id,
      );
      r = row ? { row, cells: JSON.parse(row.fields) as Cells } : null;
      rows.set(k, r);
    }
    return r;
  };

  const out: Emission[] = [];
  // A row sent whole in this response already shows its latest state, so later patches to it add nothing. The whole row then stands for the version of the last patch it absorbed:
  // a client takes a change's seq as the version of every field it carries, and a lower number would make its next edit look concurrent with a change it has already seen.
  const whole = new Map<string, Change>();
  let used = 0,
    last = cursor,
    stopped = false,
    weight = 0;
  const heavy = (e: Emission): void => {
    if (maxBytes !== undefined) weight += JSON.stringify(e.kind === "change" ? e.change : e.hide).length;
  };
  let weighed = 0;
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const c of scan) {
      last = c.seq;
      const cfg = d.catalog.get(c.entity);
      const mode = cfg.profile[who.deviceClass];
      const hit = load(c.entity, c.id);
      if (mode !== "none" && hit) {
        const { row, cells } = hit;
        const key = `${c.entity}\0${c.id}`;
        const was = seen.holds(c.entity, c.id);
        if (c.op === "delete" || row.deleted === 1) {
          if (c.op === "delete" && was) {
            out.push({
              kind: "change",
              row: key,
              terminal: true,
              change: { seq: c.seq, entity: c.entity, id: c.id, op: "delete", fields: {} },
            });
            seen.set(c.entity, c.id, false, c.seq);
            used++;
            whole.delete(key);
          }
        } else {
          const sc = viewer.scope(cfg);
          const visible = viewer.visible(sc, row, cells) && window.holds(cfg, mode, row);
          if (visible && !was) {
            const change: Change = {
              seq: c.seq,
              entity: c.entity,
              id: c.id,
              op: "upsert",
              fields: wireFields(viewer.fields(sc, cells, undefined, { row, cells })),
            };
            out.push({ kind: "change", row: key, terminal: false, change });
            seen.set(c.entity, c.id, true, c.seq);
            used++;
            whole.set(key, change);
          } else if (visible && was && c.op !== "rescan" && whole.has(key)) {
            whole.get(key)!.seq = c.seq;
          } else if (visible && was && c.op !== "rescan") {
            const f = wireFields(viewer.fields(sc, JSON.parse(c.fields) as Cells, undefined, { row, cells }));
            if (Object.keys(f).length) {
              out.push({
                kind: "change",
                row: key,
                terminal: false,
                change: { seq: c.seq, entity: c.entity, id: c.id, op: c.op, fields: f },
              });
              used++;
            }
          } else if (!visible && was) {
            out.push({ kind: "hide", row: key, terminal: true, hide: { entity: c.entity, id: c.id, seq: c.seq } });
            seen.set(c.entity, c.id, false, c.seq);
            used++;
            whole.delete(key);
          }
        }
      }
      if (maxBytes !== undefined) for (; weighed < out.length; weighed++) heavy(out[weighed]!);
      if (used >= limit || (maxBytes !== undefined && weight >= maxBytes) || cpuMs() - cpu0 >= PULL_CPU_MS) {
        stopped = true;
        break;
      }
    }
    seen.flush();
    db.exec("COMMIT");
  } catch (e) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* the failure that matters is the first */
    }
    throw e;
  }
  const exhausted = !stopped && scan.length < scanLimit;
  const head = headSeq(db);
  const next = exhausted ? Math.max(cursor, head) : last;
  const more = scanning || (!exhausted && (!stopped || last < head));
  return { epoch, ...settle(out), next, more, serverHlc };
}
