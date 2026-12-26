// records.merge, records.bulk_upsert, records.export (spec 2.9, ARCH 7.4).
// Not wired into impl.ts here: impl.ts and handlers/index.ts belong to P-L3_01, so a later packet that owns them exports createMergeHandlers next to the write and query handlers.
//
// Merge: the survivor keeps its id; each field takes the value of the record named in picks (default: the survivor's value, or the first merged
// record's value when the survivor has none). Everything the survivor loses and everything the merged records held goes to records_field_history, and the
// merged records' own history rows are copied under the survivor, so a merge keeps all history. Relations that point at a merged record are rewritten to the
// survivor (own-row links are dropped). Merged records move to Trash (30 days); the journal row (qm_merges) lets undoMerge put everything back inside the window.
// Followers, Journeys and channels live in other modules; they repoint on the record.merged event.
// Synced records are linked, not merged: a type with a sync binding is refused.
//
// Bulk upsert: match on the named fields, quiet by default (events carry quiet: true so automations skip them, spec 2.10 last bullet), idempotent: a second run of
// the same rows changes nothing. Rows are validated and planned before the first write; a store refusal on row N leaves rows before N applied (a rerun finishes the job).
//
// Export: CSV (RFC 4180, UTF-8 BOM, formula-safe) or XLSX (inline strings, stored zip). Sealed values are masked. The bytes go to the files module through deps.putFile.
import { turns } from "../../../lib/yield-loop.ts";
import { mayReadComputed } from "../../../lib/computed-fields.ts";
import { createUnique } from "../../../lib/unique-file-name.ts";
import type { ComputedSide } from "../../../lib/computed-fields.ts";
import { ARCHIVED_LINE, ARCHIVED_REASON } from "../../../lib/archived-line.ts";
import { canonical } from "../../../lib/canonical.ts";
import { formatHlc } from "../../../lib/hlc.ts";
import { mintUuid } from "../../../lib/ids.ts";
import { isHostService } from "../../../lib/trust.ts";
import { mintRecordId } from "../ids.ts";
import type { Tx } from "../../../kernel/src/store/projection.ts";
import { isSealedRef } from "../../../kernel/src/store/values.ts";
import { StoreError } from "../../../kernel/src/store/types.ts";
import { recordWriter } from "../../../kernel/src/store/records.ts";
import type {
  CreateManyResult,
  FieldDef,
  Filter,
  Store,
  StoredRecord,
  TypeDef,
} from "../../../kernel/src/store/types.ts";
import { RecordsError, fail, mapError, toRow } from "./write.ts";
import type { RecordRow, WriteCtx } from "./write.ts";
import { keepMovedValue, keepWriter, keptWriter } from "./kept-writer.ts";
import { sourceOfValue } from "./review.ts";
import { MAX_LIMIT, ensureMatchIndex, findRows, warmSearch } from "./query.ts";
import type { ViewSpec } from "./query.ts";

export const UNDO_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_MERGED = 50;
export const MAX_UPSERT_ROWS = 10_000;
/** New rows made in one commit at most: a run this long holds the loop for about 50 ms. */
const CREATE_RUN = 200;
/** The depth and origin of the call, so a replayed announcement goes on counting an Automation chain's depth as the call would have. */
export const callerStamp = (ctx: object): { depth?: number; origin?: string } => {
  const c = ctx as { depth?: unknown; origin?: unknown };
  return {
    ...(Number.isInteger(c.depth) ? { depth: c.depth as number } : {}),
    ...(typeof c.origin === "string" ? { origin: c.origin } : {}),
  };
};
/** Excel's own row limit, header included. */
export const XLSX_MAX_ROWS = 1_048_576;

export type MergeCtx = Pick<WriteCtx, "trace" | "emit"> & {
  actor?: string;
  /** Who is calling. The host's own service (hooks, the scheduler, the engine seams) is pre-authorized by the pipeline for every capability, so it changes records here as it does through records.update. */
  principal?: { kind: string; id: string };
  /** The host decision for the caller on one record. Writing an existing record, or merging records away, needs the same right the single-record capability needs (records.edit, records.delete), checked here for each record. */
  authorize?: (
    action: {
      perm: string | null;
      level: "view" | "use" | "edit" | "manage";
      cap?: string;
      fields?: readonly string[];
    },
    resource: { type: string; id: string | null },
  ) => { effect: "allow" | "deny" | "hold"; reason?: string };
};
export type ExportCtx = Pick<WriteCtx, "trace"> & {
  actor?: string;
  /** The Files module, as the caller: an export lands in their own Exports folder when no file port was handed in. */
  call?: (cap: string, input: unknown) => Promise<unknown>;
  now?: () => number;
  /** The host decision for the caller on one record. An export writes a file, which the row filter on the way out cannot reach, so the rows are checked here (the label against the clearance lives in it). */
  authorize?: (
    action: { perm: string | null; level: "view" | "use" | "edit" | "manage"; fields?: readonly string[] },
    resource: { type: string; id: string | null },
  ) => { effect: "allow" | "deny" | "hold"; reason?: string };
};

/** The rows not done when a bulk upsert stopped part way (the store went away, or a record changed under it): what was written before is kept and committed, these rows were not tried. */
export interface UpsertStopped {
  reason: "unavailable" | "version_conflict";
  row: number;
  message: string;
  notDone: number[];
}
export interface UpsertOut {
  created: number;
  updated: number;
  skipped: number;
  refused?: Array<{ row: number; reason: string; message: string }>;
  stopped?: UpsertStopped;
}

export interface MergeDeps {
  store: Store;
  tx: Tx;
  now?: () => number;
  /** Stores the export bytes as a file and returns its id (files module). */
  putFile?: (f: ExportFile) => Promise<string>;
}

/** `madeFrom` is the rows in the file: a stranger's words in one of them make the file theirs too (kernel law 6). */
type ExportFile = { name: string; mime: string; bytes: Uint8Array; madeFrom?: readonly string[] };

export interface MergeHandlers {
  "records.merge"(
    ctx: MergeCtx,
    input: { type: string; survivorId: string; mergedIds: string[]; picks: Record<string, string> },
  ): Promise<{ record: RecordRow; undoUntil: number }>;
  "records.bulk_upsert"(
    ctx: MergeCtx,
    input: {
      type: string;
      rows: Record<string, unknown>[];
      match: string[];
      runAutomations?: boolean;
      createOnly?: boolean;
      skipExisting?: boolean;
    },
  ): Promise<UpsertOut>;
  "records.export"(
    ctx: ExportCtx,
    input: { type: string; format: "csv" | "xlsx"; recordIds?: string[] } & ViewSpec,
  ): Promise<{ fileId: string }>;
}

function bad(ctx: Pick<WriteCtx, "trace">, message: string): never {
  return mapError(ctx as WriteCtx, new StoreError("invalid", message));
}

const same = (a: unknown, b: unknown): boolean => {
  const x = a === undefined ? null : a;
  const y = b === undefined ? null : b;
  if (x === y) return true;
  try {
    return canonical(x) === canonical(y);
  } catch {
    return false;
  }
};
const present = (v: unknown): boolean =>
  v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0);
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

// ---- schema owned by this file ----

const ready = new WeakSet<object>();
function ensure(tx: Tx): void {
  if (ready.has(tx)) return;
  tx.exec(`CREATE TABLE IF NOT EXISTS qm_merges (
    merge_id TEXT PRIMARY KEY, type TEXT NOT NULL, survivor TEXT NOT NULL, merged TEXT NOT NULL, before TEXT NOT NULL, rewrites TEXT NOT NULL,
    actor TEXT NOT NULL, created_at INTEGER NOT NULL, undo_until INTEGER NOT NULL, undone_at INTEGER
  )`);
  tx.exec("CREATE INDEX IF NOT EXISTS qm_merges_survivor ON qm_merges (type, survivor)");
  tx.exec(`CREATE TABLE IF NOT EXISTS records_field_history (
    type TEXT NOT NULL, id TEXT NOT NULL, field TEXT NOT NULL, value TEXT, hlc TEXT NOT NULL, actor TEXT NOT NULL, seq INTEGER NOT NULL, reason TEXT NOT NULL
  )`);
  tx.exec("CREATE INDEX IF NOT EXISTS records_field_history_row ON records_field_history (type, id, field)");
  tx.exec(
    "CREATE TABLE IF NOT EXISTS records_row_meta (type TEXT NOT NULL, id TEXT NOT NULL, owner TEXT, label INTEGER NOT NULL DEFAULT 0, holds INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (type, id))",
  );
  ready.add(tx);
}

const TYPE_NAME = /^[a-z][a-z0-9_]{0,62}$/;

async function needType(store: Store, type: string): Promise<TypeDef> {
  const def = (await store.types()).find((t) => t.name === type);
  if (!def) throw new StoreError("unknown_type", `no type ${type}`);
  return def;
}

const metaOf = (tx: Tx, type: string, id: string): { label: number; holds: number } => {
  const m = tx.get<{ label: number; holds: number }>(
    "SELECT label, holds FROM records_row_meta WHERE type = ? AND id = ?",
    type,
    id,
  );
  return { label: m?.label ?? 0, holds: m?.holds ?? 0 };
};

const rowOf = (tx: Tx, r: StoredRecord): RecordRow => toRow(r, metaOf(tx, r.type, r.id));

function historyText(kind: string | undefined, field: string, value: unknown): string {
  if (kind === "sealed") return JSON.stringify({ sealed: field, masked: true });
  try {
    return JSON.stringify(value ?? null);
  } catch {
    return "null";
  }
}

function clockSeq(tx: Tx, type: string, id: string, field: string): number {
  if (!TYPE_NAME.test(type)) return 0;
  try {
    return tx.get<{ seq: number }>(`SELECT seq FROM "rt_${type}__fm" WHERE id = ? AND field = ?`, id, field)?.seq ?? 0;
  } catch {
    return 0;
  }
}

// ---- relations ----

const isRelation = (f: FieldDef): boolean => f.kind === "link" || f.kind === "relation";
const targetOf = (f: FieldDef): string | undefined => {
  if (typeof f.to === "string") return f.to;
  const o = f["options"] as unknown;
  return isObj(o) && typeof o["target"] === "string" ? (o["target"] as string) : undefined;
};

/** The record id a relation item names, when it names a record of `type`. */
function refOf(item: unknown, type: string, bare: boolean): string | null {
  if (typeof item === "string") return bare ? item : null;
  if (isObj(item) && typeof item["urn"] === "string") {
    const urn = item["urn"];
    if (!urn.startsWith("vyre://")) return null;
    const s = urn.slice(7).split("/");
    return s.length >= 3 && s[1] === type ? (s[2] ?? null) : null;
  }
  return null;
}

function repoint(item: unknown, survivor: string): unknown {
  if (typeof item === "string") return survivor;
  if (isObj(item) && typeof item["urn"] === "string") {
    const s = (item["urn"] as string).slice(7).split("/");
    s[2] = survivor;
    return { ...item, urn: `vyre://${s.join("/")}` };
  }
  return item;
}

/** The new value of one relation field after merged ids point at the survivor, or undefined when nothing changes. */
function rewriteValue(
  value: unknown,
  type: string,
  bare: boolean,
  merged: ReadonlySet<string>,
  survivor: string,
  dropSelf: string | null,
): unknown {
  const keyOf = (x: unknown): string =>
    typeof x === "string" ? x : isObj(x) && typeof x["urn"] === "string" ? (x["urn"] as string) : canonical(x);
  if (Array.isArray(value)) {
    let hit = false;
    const out: unknown[] = [];
    const seen = new Set<string>();
    for (const item of value) {
      const ref = refOf(item, type, bare);
      let next = item;
      if (ref !== null && merged.has(ref)) {
        next = repoint(item, survivor);
        hit = true;
      }
      const nref = refOf(next, type, bare);
      if (dropSelf !== null && nref === dropSelf) {
        hit = true;
        continue;
      }
      const k = keyOf(next);
      if (seen.has(k)) {
        hit = true;
        continue;
      }
      seen.add(k);
      out.push(next);
    }
    return hit ? out : undefined;
  }
  const ref = refOf(value, type, bare);
  if (ref === null || !merged.has(ref)) return undefined;
  const next = repoint(value, survivor);
  return dropSelf !== null && refOf(next, type, bare) === dropSelf ? null : next;
}

interface Rewrite {
  type: string;
  id: string;
  field: string;
  before: unknown;
  after: unknown;
}
interface Journal {
  mergeId: string;
  type: string;
  survivor: string;
  merged: string[];
  before: Record<string, unknown>;
  rewrites: Rewrite[];
}

async function scan(store: Store, type: string, each: (r: StoredRecord) => Promise<void>): Promise<void> {
  let cursor: string | undefined;
  for (;;) {
    const page = await store.query(type, { page: { limit: MAX_LIMIT, ...(cursor ? { cursor } : {}) } });
    for (const r of page.rows) await each(r);
    if (!page.next_cursor) return;
    cursor = page.next_cursor;
  }
}

// ---- merge ----

const isSynced = (def: TypeDef): boolean => !!def["sync"] || !!def["synced"];

async function applyMerge(
  deps: MergeDeps,
  ctx: MergeCtx,
  input: { type: string; survivorId: string; mergedIds: string[]; picks: Record<string, string> },
): Promise<{ record: RecordRow; undoUntil: number }> {
  const { store, tx } = deps;
  ensure(tx);
  const now = deps.now ?? Date.now;
  const actor = ctx.actor ?? "merge";
  const def = await needType(store, input.type);
  if (def["protected"] === true)
    throw new RecordsError(
      "protected",
      `type ${input.type} is protected: its records cannot be deleted, so they cannot be merged away`,
    );
  if (isSynced(def)) bad(ctx, `${input.type} is a synced type: synced records are linked, not merged`);
  const mergedIds = [...new Set(input.mergedIds)];
  if (mergedIds.length === 0) bad(ctx, "mergedIds is empty: name at least one record to merge into the survivor");
  if (mergedIds.length > MAX_MERGED) bad(ctx, `a merge takes at most ${MAX_MERGED} records`);
  if (mergedIds.includes(input.survivorId)) bad(ctx, "the survivor cannot be one of the merged records");
  const survivor = await store.get(input.type, input.survivorId);
  if (!survivor) throw new StoreError("not_found", `no ${input.type} ${input.survivorId}`);
  // the host checked the survivor (records.delete on it); the records merged away are deleted and the survivor is rewritten, so the caller needs the same rights on them
  const may = (perm: string, id: string): void => {
    if (isHostService(ctx.principal)) return; // pre-authorized by the pipeline, as for every capability
    const d = ctx.authorize?.(
      { perm, level: "edit", cap: perm === "records.delete" ? "records.delete" : "records.update" },
      { type: "record", id },
    );
    if (d?.effect !== "allow")
      fail(
        ctx as WriteCtx,
        "permission.no_grant",
        d === undefined
          ? "This call cannot check what you may change, so it merges nothing."
          : "You may not merge these records: you cannot delete or edit one of them.",
      );
  };
  may("records.edit", input.survivorId);
  for (const id of mergedIds) may("records.delete", id);
  const merged: StoredRecord[] = [];
  for (const id of mergedIds) {
    const r = await store.get(input.type, id);
    if (!r) throw new StoreError("not_found", `no ${input.type} ${id}`);
    if (metaOf(tx, input.type, id).holds > 0) throw new RecordsError("on_hold", `record ${id} is on hold`);
    merged.push(r);
  }
  const known = new Map(def.fields.map((f) => [f.name, f]));
  const sources = new Map<string, StoredRecord>([[survivor.id, survivor], ...merged.map((r) => [r.id, r] as const)]);
  for (const [field, from] of Object.entries(input.picks)) {
    if (!known.has(field)) throw new StoreError("unknown_field", `${input.type} has no field ${field}`);
    if (!sources.has(from))
      bad(ctx, `pick for ${field} names ${from}, which is neither the survivor nor a merged record`);
  }

  // The value of every field after the merge.
  const patch: Record<string, unknown> = {};
  const before: Record<string, unknown> = {};
  /** The record each new value comes from: whoever merges did not write it, so its writer stays the one who did. */
  const from = new Map<string, StoredRecord>();
  for (const f of def.fields) {
    const pick = input.picks[f.name];
    const source =
      pick !== undefined
        ? sources.get(pick)!
        : present(survivor.data[f.name])
          ? survivor
          : (merged.find((m) => present(m.data[f.name])) ?? survivor);
    const value = source.data[f.name];
    from.set(f.name, source);
    if (!same(value, survivor.data[f.name])) {
      patch[f.name] = value === undefined ? null : value;
      before[f.name] = survivor.data[f.name] ?? null;
    }
  }

  // Relation fields on other records that point at a merged record are repointed to the survivor. That changes those records, so the caller needs edit on each of them, checked before anything is written.
  // Links other records hold to the merged ones move to the survivor as a consequence of the merge: the system does that, so it needs no edit on those records (each moved link is announced like an edit below).
  const mergedSet = new Set(mergedIds);
  const relationFieldsOf = (other: TypeDef): FieldDef[] =>
    other.fields.filter((f) => {
      if (!isRelation(f)) return false;
      const to = targetOf(f);
      return to === undefined || to === input.type;
    });
  const events: Array<{ type: string; id: string; prev: Record<string, unknown>; rec: StoredRecord }> = [];

  const journal: Journal = {
    mergeId: mintUuid(),
    type: input.type,
    survivor: survivor.id,
    merged: mergedIds,
    before,
    rewrites: [],
  };
  const removed: string[] = [];
  let updated = false;
  try {
    if (Object.keys(patch).length) {
      const writer = (rec: StoredRecord, field: string): string => sourceOfValue(tx, input.type, rec, field).actor;
      for (const field of Object.keys(patch))
        if (present(before[field])) keepWriter(tx, input.type, survivor.id, field, writer(survivor, field), beforeMerge(journal.mergeId));
      await store.update(input.type, survivor.id, patch, survivor.version);
      updated = true;
      for (const [field, value] of Object.entries(patch))
        if (value !== null) keepMovedValue(tx, input.type, survivor.id, field, writer(from.get(field)!, field));
    }
    for (const other of await store.types()) {
      const fields = relationFieldsOf(other);
      if (!fields.length) continue;
      await scan(store, other.name, async (row) => {
        if (mergedSet.has(row.id) && other.name === input.type) return;
        const next: Record<string, unknown> = {},
          prev: Record<string, unknown> = {};
        for (const f of fields) {
          const bare = targetOf(f) === input.type;
          const dropSelf = other.name === input.type && row.id === survivor.id ? survivor.id : null;
          const v = rewriteValue(row.data[f.name], input.type, bare, mergedSet, survivor.id, dropSelf);
          if (v !== undefined) {
            next[f.name] = v;
            prev[f.name] = row.data[f.name] ?? null;
            journal.rewrites.push({
              type: other.name,
              id: row.id,
              field: f.name,
              before: row.data[f.name] ?? null,
              after: v,
            });
          }
        }
        if (Object.keys(next).length) {
          const rec = await store.update(other.name, row.id, next, row.version);
          events.push({ type: other.name, id: row.id, prev, rec });
        }
      });
    }
    for (const m of merged) {
      const cur = await store.get(input.type, m.id);
      if (cur) {
        await store.remove(input.type, m.id, cur.version);
        removed.push(m.id);
      }
    }
  } catch (e) {
    await revert(deps, journal, removed, updated);
    return mapError(ctx as WriteCtx, e);
  }

  // History: what the survivor lost, what the merged records held that did not survive, and the merged records' own history.
  const stamp = formatHlc({ ms: now(), counter: 0, deviceId: "merge" });
  const tag = `merge:${journal.mergeId}`;
  const ins = (id: string, field: string, kind: string | undefined, value: unknown, reason: string): void => {
    tx.run(
      "INSERT INTO records_field_history (type, id, field, value, hlc, actor, seq, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      input.type,
      survivor.id,
      field,
      historyText(kind, field, value),
      stamp,
      actor,
      clockSeq(tx, input.type, id, field),
      reason,
    );
  };
  const final = (await store.get(input.type, survivor.id)) ?? survivor;
  for (const f of def.fields) {
    if (Object.prototype.hasOwnProperty.call(before, f.name) && present(survivor.data[f.name]))
      ins(survivor.id, f.name, f.kind, survivor.data[f.name], `${tag}:survivor_replaced`);
    for (const m of merged) {
      const v = m.data[f.name];
      if (present(v) && !same(v, final.data[f.name])) ins(m.id, f.name, f.kind, v, `${tag}:lost_from:${m.id}`);
    }
  }
  for (const id of mergedIds) {
    tx.run(
      "INSERT INTO records_field_history (type, id, field, value, hlc, actor, seq, reason) SELECT type, ?, field, value, hlc, actor, seq, ? || ':history_of:' || ? || ':' || reason FROM records_field_history WHERE type = ? AND id = ? AND reason NOT LIKE 'merge:%'",
      survivor.id,
      tag,
      id,
      input.type,
      id,
    );
  }
  const undoUntil = now() + UNDO_WINDOW_MS;
  tx.run(
    "INSERT INTO qm_merges (merge_id, type, survivor, merged, before, rewrites, actor, created_at, undo_until) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    journal.mergeId,
    input.type,
    survivor.id,
    JSON.stringify(mergedIds),
    JSON.stringify(before),
    JSON.stringify(journal.rewrites),
    actor,
    now(),
    undoUntil,
  );
  // the records whose links moved to the survivor changed like any edit: automations and sync see it
  for (const w of events) {
    const keys = Object.keys(w.prev);
    ctx.emit("record.updated", `record/${w.id}`, {
      recordId: w.id,
      type: w.type,
      fields: changedOf(keys, w.rec.data),
      prev: w.prev,
      version: w.rec.version,
    });
  }
  for (const id of mergedIds)
    ctx.emit("record.merged", `record/${survivor.id}`, { survivorId: survivor.id, mergedId: id, type: input.type });
  return { record: rowOf(tx, final), undoUntil };
}

/** Where the writer of a value the merge replaces is kept, for an undo. */
const beforeMerge = (mergeId: string): string => `merge:${mergeId}`;

/** Put everything a merge (or its failed attempt) changed back. Returns the items it could not restore. */
async function revert(
  deps: MergeDeps,
  j: Journal,
  removed: readonly string[],
  survivorUpdated: boolean,
  moved?: (w: Journal["rewrites"][number], rec: StoredRecord) => void,
): Promise<string[]> {
  const { store } = deps;
  const stuck: string[] = [];
  for (const id of removed) {
    try {
      await store.restore(j.type, id);
    } catch (e) {
      if (!(e instanceof StoreError && e.code === "invalid")) stuck.push(`restore ${id}`);
    }
  }
  for (const w of [...j.rewrites].reverse()) {
    try {
      const cur = await store.get(w.type, w.id);
      if (!cur) continue;
      if (!same(cur.data[w.field], w.after)) continue; // changed since: leave the newer value
      const back = await store.update(w.type, w.id, { [w.field]: w.before }, cur.version);
      moved?.(w, back);
    } catch {
      stuck.push(`${w.type}/${w.id}.${w.field}`);
    }
  }
  if (survivorUpdated) {
    for (const [field, was] of Object.entries(j.before)) {
      try {
        const cur = await store.get(j.type, j.survivor);
        if (!cur) break;
        await store.update(j.type, j.survivor, { [field]: was }, cur.version);
        const writer = keptWriter(deps.tx, j.type, j.survivor, field, beforeMerge(j.mergeId));
        // an undo (it says what moved) is a new write by whoever asked for it; a merge that failed puts things back as they were, whoever ran it
        if (writer !== undefined) (moved ? keepMovedValue : keepWriter)(deps.tx, j.type, j.survivor, field, writer);
      } catch {
        stuck.push(`${j.type}/${j.survivor}.${field}`);
      }
    }
  }
  return stuck;
}

interface MergeRow {
  merge_id: string;
  type: string;
  survivor: string;
  merged: string;
  before: string;
  rewrites: string;
  actor: string;
  created_at: number;
  undo_until: number;
  undone_at: number | null;
}

/** The most recent merge into a survivor that is still open, or the one named by mergeId. */
export function findMerge(
  deps: Pick<MergeDeps, "tx">,
  o: { survivorId?: string; mergeId?: string },
): {
  mergeId: string;
  type: string;
  survivorId: string;
  mergedIds: string[];
  createdAt: number;
  undoUntil: number;
  undoneAt?: number;
} | null {
  ensure(deps.tx);
  const r = o.mergeId
    ? deps.tx.get<MergeRow>("SELECT * FROM qm_merges WHERE merge_id = ?", o.mergeId)
    : deps.tx.get<MergeRow>(
        "SELECT * FROM qm_merges WHERE survivor = ? AND undone_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1",
        o.survivorId ?? "",
      );
  if (!r) return null;
  return {
    mergeId: r.merge_id,
    type: r.type,
    survivorId: r.survivor,
    mergedIds: JSON.parse(r.merged) as string[],
    createdAt: r.created_at,
    undoUntil: r.undo_until,
    ...(r.undone_at !== null ? { undoneAt: r.undone_at } : {}),
  };
}

/** Undo a merge inside its 30 days: merged records come back from Trash, relations and survivor fields return, the history rows of the merge go. Needs records.delete (host). */
export async function undoMerge(
  deps: MergeDeps,
  ctx: Pick<WriteCtx, "trace"> & { emit?: WriteCtx["emit"] },
  o: { survivorId?: string; mergeId?: string },
): Promise<{ restored: string[]; unrestored: string[] }> {
  ensure(deps.tx);
  const now = (deps.now ?? Date.now)();
  const row = o.mergeId
    ? deps.tx.get<MergeRow>("SELECT * FROM qm_merges WHERE merge_id = ?", o.mergeId)
    : deps.tx.get<MergeRow>(
        "SELECT * FROM qm_merges WHERE survivor = ? AND undone_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1",
        o.survivorId ?? "",
      );
  if (!row) throw new StoreError("not_found", "no merge to undo");
  if (row.undone_at !== null) bad(ctx, "this merge was already undone");
  if (now > row.undo_until) bad(ctx, "the 30 days to undo this merge have passed");
  const j: Journal = {
    mergeId: row.merge_id,
    type: row.type,
    survivor: row.survivor,
    merged: JSON.parse(row.merged) as string[],
    before: JSON.parse(row.before) as Record<string, unknown>,
    rewrites: JSON.parse(row.rewrites) as Rewrite[],
  };
  // the links that moved to the survivor move back; each is announced like an edit, so sync and automations that saw them move see them return
  const unrestored = await revert(deps, j, j.merged, true, (w, rec) => {
    ctx.emit?.("record.updated", `record/${w.id}`, {
      recordId: w.id,
      type: w.type,
      fields: { [w.field]: w.before ?? null },
      prev: { [w.field]: w.after },
      version: rec.version,
    });
  });
  deps.tx.run(
    "DELETE FROM records_field_history WHERE type = ? AND id = ? AND reason LIKE ?",
    j.type,
    j.survivor,
    `merge:${j.mergeId}:%`,
  );
  deps.tx.run("UPDATE qm_merges SET undone_at = ? WHERE merge_id = ?", now, j.mergeId);
  return { restored: j.merged.filter((id) => !unrestored.includes(`restore ${id}`)), unrestored };
}

// ---- bulk upsert ----

function keyFor(row: Record<string, unknown>, match: readonly string[]): string {
  return canonical(match.map((m) => row[m]));
}

const changedOf = (keys: string[], data: Record<string, unknown>): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null;
  return out;
};

async function upsert(
  deps: MergeDeps,
  ctx: MergeCtx,
  input: {
    type: string;
    rows: Record<string, unknown>[];
    match: string[];
    runAutomations?: boolean;
    createOnly?: boolean;
    skipExisting?: boolean;
  },
): Promise<UpsertOut> {
  const { store, tx } = deps;
  ensure(tx);
  const def = await needType(store, input.type);
  const known = new Map(def.fields.map((f) => [f.name, f]));
  const createOnly = input.createOnly === true; // every row is a new record: nothing is matched
  if (!createOnly && !input.match.length)
    bad(ctx, "match is empty: name the fields that identify a row (for example email)");
  for (const m of input.match) {
    const f = known.get(m);
    if (!f) throw new StoreError("unknown_field", `${input.type} has no field ${m}`);
    if (f.kind === "sealed") bad(ctx, `${m} is sealed and cannot be a match field`);
  }
  if (input.rows.length > MAX_UPSERT_ROWS)
    bad(ctx, `a bulk upsert takes at most ${MAX_UPSERT_ROWS} rows: split them into smaller batches`);
  const quiet = input.runAutomations !== true;
  // each record made below is announced by a record.created module event after the call: its own event says how, so a stop between the two writes can be repaired at the next start
  const writer = recordWriter.getStore();
  if (writer) writer.announce = { ...(quiet ? { quiet: true } : {}), ...callerStamp(ctx) };

  // Plan: one entry per distinct match key; later rows with the same key fold into the first. With createOnly every row is its own new record.
  interface Plan {
    existing: { id: string; version: number; fields: Record<string, unknown> } | null;
    values: Record<string, unknown>;
    index: number;
    folded: number[];
    blocked?: "hold" | "deny" | "blind" | "archived";
    hold?: string;
    skip?: boolean;
  }
  const plans = new Map<string, Plan>();
  warmSearch(tx, input.type);
  if (!createOnly) ensureMatchIndex(tx, input.type, input.match);
  const turn = turns();
  for (let i = 0; i < input.rows.length; i++) {
    await turn();
    const row = input.rows[i];
    if (!isObj(row)) bad(ctx, `row ${i} is not an object`);
    for (const k of Object.keys(row!))
      if (!known.has(k)) throw new StoreError("unknown_field", `row ${i}: ${input.type} has no field ${k}`);
    for (const m of input.match) if (!present(row![m])) bad(ctx, `row ${i} has no value for match field ${m}`);
    if (createOnly) {
      plans.set(`#${i}`, { existing: null, values: { ...row! }, index: i, folded: [] });
      continue;
    }
    const key = keyFor(row!, input.match);
    const prior = plans.get(key);
    if (prior) {
      Object.assign(prior.values, row);
      prior.folded.push(i);
      continue;
    }
    const filter: Filter = { and: input.match.map((m) => ({ field: m, op: "eq" as const, value: row![m] })) };
    // sorted by the match fields, so the match index answers the filter and the order together (by created_at, the planner could walk the whole type in that order instead)
    const found = findRows(tx, input.type, {
      filter,
      sort: input.match.map((field) => ({ field, dir: "asc" as const })),
      limit: ctx.authorize ? 100 : 2,
    });
    // Who may see and change what is decided before anything is compared or counted, so the answer carries nothing a caller could not have learned from records.query plus records.create:
    // a match they cannot see is no match (the row is created), a match they can see but not edit is refused whatever the row holds, two visible matches are told to resolve the duplicates.
    const seen = found.rows
      .map((r) => {
        const note: { approval?: string } = {};
        return { r, v: judge(ctx, r.id, input.match, note), note };
      })
      .filter((x) => x.v !== "hidden");
    if (seen.length && input.skipExisting === true) {
      plans.set(key, { existing: null, values: { ...row! }, index: i, folded: [], skip: true });
      continue;
    }
    const blocked = seen.find((x) => x.v !== "allow");
    if (blocked) {
      plans.set(key, {
        existing: null,
        values: { ...row! },
        index: i,
        folded: [],
        blocked: blocked.v as "hold" | "deny" | "blind" | "archived",
        ...(blocked.note.approval ? { hold: blocked.note.approval } : {}),
      });
      continue;
    }
    if (seen.length > 1)
      throw new StoreError(
        "unique_violation",
        `row ${i}: ${seen.length} records already match ${input.match.join(", ")}; resolve the duplicates first`,
      );
    const hit = seen[0]?.r;
    plans.set(key, {
      existing: hit ? { id: hit.id, version: hit.version, fields: hit.fields } : null,
      values: { ...row! },
      index: i,
      folded: [],
    });
  }

  let created = 0;
  let updated = 0;
  let skipped = 0;
  // a row the caller may not write, or the store refuses (a locked field, a record on hold), is reported for that row and the rest of the batch goes on
  const refused: Array<{ row: number; reason: string; message: string }> = [];
  const refuse = (plan: Plan, reason: string, message: string): void => {
    for (const r of [plan.index, ...plan.folded]) refused.push({ row: r, reason, message });
  };
  // There is no transaction: when the call stops part way the rows already written stay.
  // so a store that goes away (or a record that changes under the batch) stops the loop and the call still answers: what was written is committed with its events, and the rows not tried are listed.
  const all = [...plans.values()];
  let stopped: UpsertStopped | undefined;
  // New records are made a run at a time (one commit for the run, the store's group commit) instead of one commit each: a run is the consecutive new rows from here, and each row still gets its own result, so a
  // refused row is refused alone and the order of the events is the order of the rows. When the run cannot be made as a whole the rows are made one by one, as before.
  const madeBy = new Map<Plan, CreateManyResult>();
  const tried = new Set<Plan>(); // rows of a run that failed as a whole: one attempt per window, then the rows go one at a time
  const makeRun = async (from: number): Promise<void> => {
    if (!store.createMany) return;
    const run: Plan[] = [];
    for (let j = from; j < all.length && run.length < CREATE_RUN; j++) {
      const p = all[j]!;
      if (p.skip || p.blocked || p.existing) break;
      run.push(p);
    }
    if (run.length < 2) return;
    for (const p of run) tried.add(p);
    try {
      const res = await store.createMany(
        input.type,
        run.map((p) => ({ id: mintRecordId(), data: p.values })),
      );
      // a commit that failed as a whole rolled the run back and answers every row "unavailable" (one poison row does this to its 199 neighbours): nothing was made, so the rows are made one at a time below and
      // only the row that fails is stopped on, as before
      if (res.every((r) => !r.ok && r.error instanceof StoreError && r.error.code === "unavailable")) return;
      run.forEach((p, k) => madeBy.set(p, res[k]!));
    } catch {
      /* the run could not be tried at all (the type is gone): the rows are made one at a time below and meet the same refusal one by one. A commit that fails comes back as a refusal of every row of the run, nothing made. */
    }
  };
  for (let at = 0; at < all.length && !stopped; at++) {
    await turn();
    const plan = all[at]!;
    const stop = (reason: UpsertStopped["reason"], message: string): void => {
      stopped = {
        reason,
        row: plan.index,
        message,
        notDone: all
          .slice(at)
          .flatMap((p) => [p.index, ...p.folded])
          .sort((a, b) => a - b),
      };
    };
    try {
      if (plan.skip) {
        skipped += 1 + plan.folded.length;
        continue;
      }
      if (plan.blocked) {
        if (plan.blocked === "hold")
          refuse(
            plan,
            "needs_approval",
            `A change to this record needs approval${plan.hold ? ` from ${plan.hold}` : ""}, so this row was not written.`,
          );
        else if (plan.blocked === "archived") refuse(plan, ARCHIVED_REASON, ARCHIVED_LINE);
        else
          refuse(
            plan,
            "not_allowed",
            plan.blocked === "blind"
              ? "This call cannot check what you may edit, so it changes no existing record."
              : "You may not edit this record.",
          );
        continue;
      }
      if (!plan.existing) {
        if (!madeBy.has(plan) && !tried.has(plan)) await makeRun(at);
        const pre = madeBy.get(plan);
        if (pre && !pre.ok) throw pre.error;
        const rec = pre ? pre.record : await store.create(input.type, mintRecordId(), plan.values);
        created++;
        skipped += plan.folded.length;
        ctx.emit("record.created", `record/${rec.id}`, {
          recordId: rec.id,
          type: rec.type,
          fields: { ...rec.data },
          ...(quiet ? { quiet: true } : {}),
        });
        continue;
      }
      // an existing record is changed under exactly the rules of records.update: the store's field locks and write-once rules (edit on the record was decided in the plan)
      const diff: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(plan.values)) if (!same(plan.existing.fields[k], v)) diff[k] = v;
      if (!Object.keys(diff).length) {
        skipped += 1 + plan.folded.length;
        continue;
      }
      const rec = await store.update(input.type, plan.existing.id, diff, plan.existing.version);
      updated++;
      skipped += plan.folded.length;
      const keys = Object.keys(diff);
      // the values the row replaced, an empty field as empty (null), so undoing the Run clears what the import filled
      const prev: Record<string, unknown> = {};
      for (const k of keys)
        prev[k] = Object.prototype.hasOwnProperty.call(plan.existing.fields, k) ? plan.existing.fields[k] : null;
      ctx.emit("record.updated", `record/${rec.id}`, {
        recordId: rec.id,
        type: rec.type,
        fields: changedOf(keys, rec.data),
        prev,
        version: rec.version,
        ...(quiet ? { quiet: true } : {}),
      });
    } catch (e) {
      if (e instanceof RecordsError) {
        refuse(plan, e.reason, e.message);
        continue;
      }
      // a store that is down is a failed call, not a refused row; a row that vanished or clashes is that row's result
      if (e instanceof StoreError && (e.code === "unavailable" || e.code === "version_conflict")) {
        stop(e.code, e.message);
        continue;
      }
      if (e instanceof StoreError) {
        refuse(plan, e.code, e.message);
        continue;
      }
      throw e;
    }
  }
  return { created, updated, skipped, ...(refused.length ? { refused } : {}), ...(stopped ? { stopped } : {}) };
}

/**
 * What this caller may do with an existing record the rows matched. "hidden": they cannot see it (or the fields it was matched on), so the row is treated as unmatched, as records.query plus
 * records.create would. "deny"/"hold": they can see it but may not edit it, or the edit waits for approval. "blind": the call carries no way to check, so nothing existing is changed.
 */
function judge(
  ctx: MergeCtx,
  id: string,
  matchFields: readonly string[],
  note: { approval?: string } = {},
): "allow" | "hold" | "deny" | "blind" | "archived" | "hidden" {
  if (isHostService(ctx.principal)) return "allow"; // pre-authorized by the pipeline, as for every capability
  if (!ctx.authorize) return "blind";
  const at = { type: "record", id };
  if (ctx.authorize({ perm: null, level: "view", fields: matchFields }, at).effect !== "allow") return "hidden";
  const d = ctx.authorize({ perm: "records.edit", level: "edit", cap: "records.update" }, at);
  if (d.effect === "hold") {
    const who = /^needs_approval: (.+)$/.exec(d.reason ?? "")?.[1];
    if (who) note.approval = who;
  }
  if (d.reason === ARCHIVED_REASON) return "archived";
  return d.effect === "allow" ? "allow" : d.effect === "hold" ? "hold" : "deny";
}

function mapErr(ctx: Pick<WriteCtx, "trace">, e: unknown): unknown {
  try {
    return mapError(ctx as WriteCtx, e);
  } catch (out) {
    return out;
  }
}

// ---- export ----

const FORMULA = /^[=+\-@\t\r]/;

/** One cell as text. Sealed values never leave: present shows a mask. */
export function cellText(f: FieldDef, v: unknown): { text: string; number?: number } {
  if (v === null || v === undefined) return { text: "" };
  if (f.kind === "sealed" || isSealedRef(v)) return { text: isObj(v) && v["present"] === false ? "" : "[sealed]" };
  if (typeof v === "number") return { text: String(v), number: v };
  if (typeof v === "boolean") return { text: v ? "true" : "false" };
  if (typeof v === "string") return { text: v };
  if (f.kind === "money" && isObj(v) && typeof v["amount"] === "number")
    return { text: `${v["amount"]} ${String(v["currency"] ?? "")}`.trim() };
  if (Array.isArray(v) && v.every((x) => typeof x === "string")) return { text: JSON.stringify(v) };
  try {
    return { text: canonical(v) };
  } catch {
    return { text: JSON.stringify(v) };
  }
}

const csvCell = (c: { text: string; number?: number }, plainText: boolean): string => {
  let s = c.text;
  if (c.number === undefined && plainText && FORMULA.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

/** Rows between two checks of the clock when a big file is built: a check costs little, a turn is only taken when the budget is spent. */
const BUILD_STEP = 200;

/** Joins parts into one array (a copy of memory, not of text). */
function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The csv bytes. The text is built and encoded a few hundred rows at a time with a turn between, so a file of tens of thousands of rows never holds the event loop. */
export async function toCsv(
  columns: readonly FieldDef[],
  rows: readonly Record<string, unknown>[],
  turn: () => Promise<void> = async () => {},
): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  let lines = [`\ufeff${columns.map((c) => csvCell({ text: c.label ?? c.name }, true)).join(",")}`];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    lines.push(columns.map((c) => csvCell(cellText(c, r[c.name]), true)).join(","));
    if (lines.length >= BUILD_STEP) {
      parts.push(enc.encode(`${lines.join("\r\n")}\r\n`));
      lines = [];
      await turn();
    }
  }
  if (lines.length) parts.push(enc.encode(`${lines.join("\r\n")}\r\n`));
  return concat(parts);
}

const xmlEsc = (s: string): string =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const colName = (i: number): string => {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
/** The crc of a big array, a slice at a time with a turn between. */
const crc32 = async (b: Uint8Array, turn: () => Promise<void>): Promise<number> => {
  let c = 0xffffffff;
  for (let from = 0; from < b.length; from += 262_144) {
    const to = Math.min(b.length, from + 262_144);
    for (let i = from; i < to; i++) c = CRC[(c ^ b[i]!) & 0xff]! ^ (c >>> 8);
    await turn();
  }
  return (c ^ 0xffffffff) >>> 0;
};

/** A zip with stored (uncompressed) entries. */
export async function zipStore(
  files: readonly { name: string; data: Uint8Array }[],
  turn: () => Promise<void> = async () => {},
): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = await crc32(f.data, turn);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true);
    lh.setUint16(4, 20, true);
    lh.setUint16(6, 0x0800, true);
    lh.setUint16(8, 0, true);
    lh.setUint16(10, 0, true);
    lh.setUint16(12, 0x21, true);
    lh.setUint32(14, crc, true);
    lh.setUint32(18, f.data.length, true);
    lh.setUint32(22, f.data.length, true);
    lh.setUint16(26, name.length, true);
    lh.setUint16(28, 0, true);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint16(4, 20, true);
    ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true);
    ch.setUint16(10, 0, true);
    ch.setUint16(12, 0, true);
    ch.setUint16(14, 0x21, true);
    ch.setUint32(16, crc, true);
    ch.setUint32(20, f.data.length, true);
    ch.setUint32(24, f.data.length, true);
    ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    locals.push(new Uint8Array(lh.buffer), name, f.data);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const size = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return concat([...locals, ...central, new Uint8Array(end.buffer)]);
}

export async function toXlsx(
  sheet: string,
  columns: readonly FieldDef[],
  rows: readonly Record<string, unknown>[],
  turn: () => Promise<void> = async () => {},
): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const cell = (ref: string, c: { text: string; number?: number }): string => {
    if (c.number !== undefined) return `<c r="${ref}"><v>${c.number}</v></c>`;
    if (c.text === "") return "";
    const text = c.text.length > 32767 ? c.text.slice(0, 32767) : c.text;
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(text)}</t></is></c>`;
  };
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  // the sheet is built and encoded a few hundred rows at a time with a turn between (see toCsv), then joined as bytes
  const sheetParts: Uint8Array[] = [
    enc.encode(`${xml}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>`),
  ];
  let body: string[] = [
    `<row r="1">${columns.map((c, i) => cell(`${colName(i)}1`, { text: c.label ?? c.name })).join("")}</row>`,
  ];
  for (let n = 0; n < rows.length; n++) {
    const r = rows[n]!;
    body.push(
      `<row r="${n + 2}">${columns.map((c, i) => cell(`${colName(i)}${n + 2}`, cellText(c, r[c.name]))).join("")}</row>`,
    );
    if (body.length >= BUILD_STEP) {
      sheetParts.push(enc.encode(body.join("")));
      body = [];
      await turn();
    }
  }
  sheetParts.push(enc.encode(`${body.join("")}</sheetData></worksheet>`));
  const name = xmlEsc(sheet.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Sheet1");
  return zipStore(
    [
      {
        name: "[Content_Types].xml",
        data: enc.encode(
          `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
        ),
      },
      {
        name: "_rels/.rels",
        data: enc.encode(
          `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
        ),
      },
      {
        name: "xl/workbook.xml",
        data: enc.encode(
          `${xml}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
        ),
      },
      {
        name: "xl/_rels/workbook.xml.rels",
        data: enc.encode(
          `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
        ),
      },
      {
        name: "xl/worksheets/sheet1.xml",
        data: concat(sheetParts),
      },
    ],
    turn,
  );
}

/** An export is a file in the caller's own Exports folder (Personal), made through the Files module as the caller, so what they cannot read was never in it and the file is theirs to share. */
export function filesPort(
  call: (cap: string, input: unknown, opts?: { madeFrom?: readonly string[] }) => Promise<unknown>,
  trace: string,
): (f: ExportFile) => Promise<string> {
  return async (f) => {
    const root = ((await call("files.tree", {})) as { roots: { key: string; folderId?: string }[] }).roots.find(
      (r) => r.key === "personal",
    )?.folderId;
    if (!root) throw new Error("the caller has no Personal folder for the export");
    const inside = async (): Promise<string | undefined> =>
      (
        (await call("files.list", { folder: root })) as {
          folders?: { folderId: string; name: string }[];
          files?: { fileId: string; name: string }[];
        }
      ).folders?.find((x) => x.name === "Exports")?.folderId;
    let folder = await inside();
    if (!folder) {
      try {
        folder = (
          (await call("files.folder.create", {
            parentId: root,
            name: "Exports",
            idempotencyKey: `exports-folder:${trace}`,
          })) as { folder: { folderId: string } }
        ).folder.folderId;
      } catch {
        folder = await inside();
      }
    }
    if (!folder) throw new Error("no folder for the export");
    const dot = f.name.lastIndexOf(".");
    const stem = dot > 0 ? f.name.slice(0, dot) : f.name;
    // A person may export as often as they like: a second file of the same name in the folder (the name is the table and the day) is saved as "name (2).csv", then "(3)": the first free number among the names
    // the caller can see (the folder is listed once), and the call never fails over a name.
    return createUnique(
      f.name,
      async () =>
        (
          (await call("files.list", { folder, q: stem.slice(0, 200), limit: 500 })) as { files?: { name: string }[] }
        ).files?.map((x) => x.name) ?? [],
      async (name) =>
        (
          (await call("files.create", {
            folderId: folder,
            name,
            mime: f.mime,
            content: { base64: Buffer.from(f.bytes).toString("base64") },
            // the key names the file asked for: the same name replays the same file (an outer layer that runs the call again with the same trace), a different name is a new key
            idempotencyKey: `export:${trace}:${name}`,
          }, { madeFrom: f.madeFrom ?? [] })) as { file: { fileId: string } }
        ).file.fileId,
    );
  };
}

async function exportRows(
  deps: MergeDeps,
  ctx: ExportCtx,
  input: { type: string; format: "csv" | "xlsx"; recordIds?: string[] } & ViewSpec,
): Promise<{ fileId: string }> {
  const { store, tx } = deps;
  ensure(tx);
  const putFile = deps.putFile ?? (ctx.call ? filesPort(ctx.call, ctx.trace.traceId) : undefined);
  if (!putFile) throw new Error("records.export needs a file store: createMergeHandlers was given no putFile");
  // fail closed: a file cannot be filtered after it is written, so with no way to ask what the caller may read, nothing is exported
  if (!ctx.authorize)
    fail(ctx as WriteCtx, "permission.no_grant", "This export cannot check what you may read, so it exports nothing.");
  const def = await needType(store, input.type);
  const wanted = input.fields && input.fields.length ? input.fields : def.fields.map((f) => f.name);
  const byName = new Map(def.fields.map((f) => [f.name, f]));
  const columns: FieldDef[] = [];
  for (const name of wanted) {
    const f = byName.get(name);
    if (!f) throw new StoreError("unknown_field", `${input.type} has no field ${name}`);
    columns.push(f);
  }
  const cap = input.format === "xlsx" ? XLSX_MAX_ROWS - 1 : Number.MAX_SAFE_INTEGER;
  const want = input.limit ?? Number.MAX_SAFE_INTEGER;
  // a hand-picked selection: only these ids, taken from what the view returns, so an id the caller may not read (or that is gone) simply is not there
  const picked = input.recordIds === undefined ? null : new Set(input.recordIds);
  const rows: Record<string, unknown>[] = [];
  const written: string[] = [];
  // the loop gives the event loop a turn every few milliseconds: a big export (tens of thousands of rows, a column asked for each when a grant hides one) never holds it
  const turn = turns();
  const first: ViewSpec = {
    ...(input.filter !== undefined ? { filter: input.filter } : {}),
    ...(input.sort ? { sort: input.sort } : {}),
    limit: MAX_LIMIT,
  };
  const computedNames = new Set(
    def.fields.filter((f) => ["formula", "lookup", "rollup"].includes(String(f["ftype"] ?? ""))).map((f) => f.name),
  );
  // the fields the filter and the sort name, split into plain and computed ones
  const named = new Set<string>();
  const walk = (f: unknown): void => {
    if (!f || typeof f !== "object") return;
    const o = f as Record<string, unknown>;
    for (const k of ["and", "or"]) if (Array.isArray(o[k])) (o[k] as unknown[]).forEach(walk);
    if (o["not"] !== undefined) walk(o["not"]);
    if (typeof o["field"] === "string") named.add(o["field"].split(".")[0]!);
  };
  walk(input.filter);
  for (const k of input.sort ?? []) named.add(k.field.split(".")[0]!);
  const judged = {
    plain: [...named].filter((f) => !computedNames.has(f) && f !== "id" && byName.has(f)),
    computed: [...named].filter((f) => computedNames.has(f)),
  };
  // the first `offset` rows are skipped here, among the rows the caller may have (not in the query): an offset the query counted would count the rows left out too, and stepping it would say which they were
  let toSkip = input.offset ?? 0;
  let cursor: string | undefined;
  for (;;) {
    const res = findRows(tx, input.type, { ...first, ...(cursor ? { cursor } : {}) });
    for (const r of res.rows) {
      await turn();
      if (picked !== null && !picked.has(r.id)) continue;
      // only what the caller may read goes into the file, picked or not
      if (ctx.authorize({ perm: null, level: "view" }, { type: "record", id: r.id }).effect !== "allow") continue;
      if (rows.length >= want) break;
      if (rows.length >= cap) bad(ctx, "Excel holds at most 1,048,575 data rows: export CSV or narrow the view");
      // and only the columns the caller may read: a grant can hide a field (and a label can lift it out of reach), and a file cannot be filtered after it is written. Asked for every column at once (the common case: nothing
      // is hidden), then column by column for a row where something is
      const names = columns.map((c) => c.name);
      const at = { type: "record", id: r.id };
      // computed values (formula, lookup, rollup) come from the side table, and only when the caller may read everything they were computed from: the same rule a read applies
      const sideOf = (type: string, id: string): readonly ComputedSide[] => {
        try {
          return tx.all<ComputedSide>(
            "SELECT field, value, inputs, kind, computed_at, link_ids FROM records_computed WHERE type = ? AND id = ?",
            type,
            id,
          );
        } catch {
          return [];
        }
      };
      const side = sideOf(input.type, r.id);
      const readable = (c: ComputedSide): boolean =>
        mayReadComputed(
          {
            visibleOn: (t, i, fs) =>
              ctx.authorize!({ perm: null, level: "view", fields: [...fs] }, { type: "record", id: i }).effect ===
              "allow",
            sideOf,
          },
          input.type,
          r.id,
          c,
        );
      // a filter or sort that names a field the caller cannot read on this record would pick or place the record by a value they may not know: the record is left out
      if (
        judged.plain.some((f) => ctx.authorize!({ perm: null, level: "view", fields: [f] }, at).effect !== "allow") ||
        judged.computed.some((f) => {
          const c = side.find((x) => x.field === f);
          return !c || !readable(c);
        })
      )
        continue;
      if (toSkip > 0) {
        toSkip--;
        continue;
      }
      written.push(r.id);
      const fieldsOf: Record<string, unknown> = { ...r.fields };
      for (const c of side)
        if (computedNames.has(c.field) && readable(c))
          fieldsOf[c.field] = c.value === null ? null : JSON.parse(c.value);
      if (ctx.authorize({ perm: null, level: "view", fields: names }, at).effect === "allow")
        rows.push(Object.fromEntries(columns.map((c) => [c.name, fieldsOf[c.name]])));
      else
        rows.push(
          Object.fromEntries(
            columns
              .filter((c) => ctx.authorize!({ perm: null, level: "view", fields: [c.name] }, at).effect === "allow")
              .map((c) => [c.name, fieldsOf[c.name]]),
          ),
        );
    }
    if (!res.next || rows.length >= want || (picked !== null && picked.size === 0)) break;
    cursor = res.next;
  }
  const stamp = new Date((deps.now ?? Date.now)()).toISOString().slice(0, 10);
  const base = `${input.type}-${stamp}`;
  const fileId =
    input.format === "csv"
      ? await putFile({
          name: `${base}.csv`,
          mime: "text/csv; charset=utf-8",
          bytes: await toCsv(columns, rows, turn),
          madeFrom: written,
        })
      : await putFile({
          name: `${base}.xlsx`,
          mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          bytes: await toXlsx(def.label ?? def.name, columns, rows, turn),
          madeFrom: written,
        });
  return { fileId };
}

// ---- handlers ----

export function createMergeHandlers(deps: MergeDeps): MergeHandlers {
  return {
    "records.merge": (ctx, input) =>
      applyMerge(deps, ctx, input).catch((e) => {
        throw mapErr(ctx, e);
      }),
    "records.bulk_upsert": (ctx, input) =>
      upsert(deps, ctx, input).catch((e) => {
        throw mapErr(ctx, e);
      }),
    "records.export": (ctx, input) =>
      exportRows(deps, ctx, input).catch((e) => {
        throw mapErr(ctx, e);
      }),
  };
}
