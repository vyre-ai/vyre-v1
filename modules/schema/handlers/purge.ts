// When the restore window of a dropped field (or type) ends, its values are taken out of every copy for good. A drop keeps the values in Trash for 30 days (sc_trash.payload) so the field can be restored; nothing
// removed them after that, and the Space log, the record store's own log, the change feed and the field history kept them as well. This job takes expired Trash entries one at a time under a time budget, and for
// each one cleans the copies of ALL the fields of the entry in ONE pass over the type's log: a page at a time, the rows of the page are written again first (record.rebased) and only then are the page's old events
// erased, so a stop between the two repeats the page and never leaves an erased event without its row state; the loop is given back between pages. The host then scrubs the Space log, the kept answers and the search
// index once for the whole set. A field that is back in the type (restored, or added again under the same key) is not cleaned: its values are live; only the old Trash entry goes.
import { truncateWalAsync } from "../../../lib/wal.ts";
import { realClock } from "../../../kernel/src/clock/index.ts";
import { wipeFreePages } from "../../../lib/wipe-free.ts";
import { deadTypes, purgeDeadType } from "./purge-type.ts";
import { formerNames, takenAgain, takenAt } from "./former-names.ts";
import { isErased } from "../../../kernel/src/events/compact.ts";
import { isSealedRef } from "../../../kernel/src/store/values.ts";
import { turns } from "../../../lib/yield-loop.ts";
import { nowOf, allDefs } from "../projections.ts";
import type { SchemaDeps } from "../projections.ts";
import { schemaVault } from "./seal.ts";
import { recordsIn, typeHeld } from "./holds.ts";
import { tidyRestored } from "./trash-restore.ts";
import type { HoldAsker } from "./holds.ts";

interface TrashRow {
  id: number;
  type: string;
  field: string | null;
  payload: string;
  dropped_at: number;
}

/** Set while the name an entry dropped is in use again (or another entry of it is still waiting): only what was written up to the drop is cleaned, so nothing written under the name since is touched. */
export interface Bound {
  until?: number;
}

/** The last moment a name surely meant what was deleted: just before the change that brought it into use again, whatever else changed before that. The change that gave the name up writes its own rows a little after `at`, so it never ends earlier than that. */
function untilTaken(deps: SchemaDeps, type: string, name: string, at: number): number | undefined {
  const again = takenAgain(deps.tx, type, name, at);
  return again === undefined ? undefined : Math.max(at, again - 1);
}

const plain = (v: unknown): boolean => v !== undefined && v !== null && !isSealedRef(v);
const PAGE = 500;

/** Where an event keeps a record's values: `fields` is what a put back into a binned record writes for the devices. */
const HOLDING = ["data", "before", "fields"] as const;

/** Does this old event hold a plaintext of one of the fields? Created and updated events carry the whole row (`data`) and what it was (`before`). */
function holdsAny(payload: Record<string, unknown>, type: string, fields: ReadonlySet<string>): boolean {
  if (payload["type"] !== type) return false;
  for (const k of HOLDING) {
    const part = payload[k];
    if (part && typeof part === "object")
      for (const f of fields) if (plain((part as Record<string, unknown>)[f])) return true;
  }
  return false;
}

/** The payload of a log entry with the named fields taken out of what it says the record held. */
function without(payload: Record<string, unknown>, fields: ReadonlySet<string>): Record<string, unknown> {
  const out = { ...payload };
  for (const k of HOLDING) {
    const part = out[k];
    if (part && typeof part === "object")
      out[k] = Object.fromEntries(Object.entries(part).filter(([f]) => !fields.has(f)));
  }
  return out;
}

/**
 * Fold the journal in, hand freed pages back where the file gives them back by itself (auto_vacuum = incremental), and write zeros over every page that stays unused (an older value, or a dropped table, may still
 * be readable there). Never a VACUUM of a live file (it holds the one writer). False when the log could not be folded in: the next run does it again.
 */
async function scrubFile(db: Parameters<typeof wipeFreePages>[0]): Promise<boolean> {
  // asked again while another connection (the checkpoint worker's pass, a reader) holds the log, with the loop free in between
  const folded = await truncateWalAsync(db);
  const pragma = (name: string): number =>
    Number((db.prepare(`PRAGMA ${name}`).get() as Record<string, unknown>)[name]);
  if (pragma("auto_vacuum") === 2)
    for (let guard = 0; guard < 100 && pragma("freelist_count") > 0; guard++) db.exec("PRAGMA incremental_vacuum(256)");
  await wipeFreePages(db, turns(5), () => realClock.monotonic!());
  return (await truncateWalAsync(db)) && folded;
}

/** A purge that could not finish cleaning the Space file leaves a row here; the doctor shows it (doctor.ts purgeOwedCompactFinding) until a later run or a compact has done it. */
function owe(deps: SchemaDeps, type: string, events: number): void {
  const db = deps.host!.store.db;
  const pragma = (name: string): number =>
    Number((db.prepare(`PRAGMA ${name}`).get() as Record<string, unknown>)[name]);
  deps.tx.exec(
    "CREATE TABLE IF NOT EXISTS sc_purge_owed (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, type TEXT NOT NULL, bytes INTEGER NOT NULL, events INTEGER NOT NULL)",
  );
  deps.tx.run(
    "INSERT INTO sc_purge_owed (at, type, bytes, events) VALUES (?, ?, ?, ?)",
    nowOf(deps),
    type,
    pragma("page_count") * pragma("page_size"),
    events,
  );
}

/** Whether a cleaning `owe` wrote down is still to be done. */
const owes = (deps: SchemaDeps): boolean =>
  deps.tx.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'sc_purge_owed'") !== undefined &&
  deps.tx.get("SELECT 1 AS x FROM sc_purge_owed LIMIT 1") !== undefined;

/** Clean the whole file; what was owed is then done. */
async function settle(deps: SchemaDeps): Promise<void> {
  if (!deps.host) return;
  if ((await scrubFile(deps.host.store.db)) && owes(deps)) deps.tx.run("DELETE FROM sc_purge_owed");
}

/** What an earlier purge left behind (a type's index, unused pages not yet zeroed): cleaned here, at the periodic run and never at start-up. */
async function cleanLeftovers(deps: SchemaDeps): Promise<void> {
  const dead = deadTypes(deps);
  const turn = turns(5);
  let changed = false;
  for (const type of dead) if (await purgeDeadType(deps, type, turn, true)) changed = true;
  if (changed || owes(deps)) await settle(deps);
}

/** A saved view keeps the values its filter and colour rules compare with. A condition on a dropped field (or a part of one, `address.city`) loses its value and names a field no type can have: an emptied value alone
 * would match every row once a field of that name is added again. The view is refused until someone sets the condition again. */
function blankViewValues(deps: SchemaDeps, type: string, fields: ReadonlySet<string>, until = Number.MAX_SAFE_INTEGER): void {
  const { tx } = deps;
  if (!tx.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'sc_views'")) return;
  const views = tx.all<{ view_id: string; spec: string }>("SELECT view_id, spec FROM sc_views WHERE type = ? AND updated_at <= ?", type, until);
  for (const view of views) {
    let hit = false;
    const spec = JSON.stringify(JSON.parse(view.spec), (_key, v: unknown) => {
      const node = v as { field?: unknown; value?: unknown } | null;
      if (typeof node?.field !== "string" || !plain(node.value) || node.value === "") return v;
      const [head] = node.field.split(".");
      if (!fields.has(head!)) return v;
      hit = true;
      return { ...node, field: `${head} (deleted)`, value: "" };
    });
    if (hit) tx.run("UPDATE sc_views SET spec = ? WHERE view_id = ?", spec, view.view_id);
  }
}

/** Take `fields` out of the record rows that still hold them, 300 rows of the table at a time, asking before each slice whether a field has come back. Answers the fields still to clean. */
async function stripRows(
  deps: SchemaDeps,
  type: string,
  fields: ReadonlySet<string>,
  still: () => Promise<ReadonlySet<string>>,
  turn: () => Promise<unknown>,
  bound: Bound,
): Promise<ReadonlySet<string>> {
  const { tx } = deps;
  let live = fields;
  if (!tx.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", `rt_${type}`)) return live;
  const range = tx.get<{ lo: number | null; hi: number | null }>(`SELECT min(rowid) AS lo, max(rowid) AS hi FROM rt_${type}`);
  if (typeof range?.lo !== "number" || typeof range.hi !== "number") return live;
  for (let from = range.lo - 1; from < range.hi; from += 300) {
    live = await still();
    if (live.size === 0) break;
    const paths = [...live].map((f) => `$.${f}`);
    const old = oldRows(bound);
    tx.run(
      `UPDATE rt_${type} SET data = json_remove(data, ${paths.map(() => "?").join(", ")}) WHERE rowid > ? AND rowid <= ? AND (${paths.map(() => "json_type(data, ?) IS NOT NULL").join(" OR ")})${old.sql}`,
      ...paths,
      from,
      from + 300,
      ...paths,
      ...old.args,
    );
    await turn();
  }
  return live;
}

/** With the name in use again, only a record that has sat in the Trash since before the drop still holds the old value: every other row was emptied by the drop or written since. */
const oldRows = (bound: Bound): { sql: string; args: number[] } =>
  bound.until === undefined
    ? { sql: "", args: [] }
    : { sql: " AND deleted_at IS NOT NULL AND updated_at <= ?", args: [bound.until] };

/** A name that a deleted field had is used again. A record that was in the Trash at the delete still holds the old value, which would show as the new field's: it goes now. A rename writes its own values into the live rows, so only the Trash is touched for it. */
export function dropOldValues(deps: SchemaDeps, type: string, field: string, trashOnly: boolean): void {
  const { tx } = deps;
  // deleted under this name, or deleted later under a name it was renamed to
  const gone = tx
    .all<{ field: string; dropped_at: number }>("SELECT field, dropped_at FROM sc_trash WHERE type = ? AND restored_at IS NULL AND json_extract(payload, '$.kind') = 'drop'", type)
    .some((d) => d.field === field || formerNames(tx, type, d.field, d.dropped_at).some((f) => f.name === field));
  if (!gone) return;
  const path = `$.${field}`;
  const inTrash = trashOnly ? ` AND id IN (SELECT id FROM rt_${type} WHERE deleted_at IS NOT NULL)` : "";
  if (tx.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'sync_rows'"))
    tx.run(`UPDATE sync_rows SET fields = json_remove(fields, ?) WHERE entity = ? AND json_type(fields, ?) IS NOT NULL${inTrash}`, path, type, path);
  tx.run(`UPDATE rt_${type} SET data = json_remove(data, ?) WHERE json_type(data, ?) IS NOT NULL${trashOnly ? " AND deleted_at IS NOT NULL" : ""}`, path, path);
}

/** The same for the copy kept for synced devices: a record in the trash is not written again, so its copy keeps the values until they are taken out here. */
async function stripSynced(
  deps: SchemaDeps,
  type: string,
  still: () => Promise<ReadonlySet<string>>,
  turn: () => Promise<unknown>,
  bound: Bound,
): Promise<void> {
  const { tx } = deps;
  if (!tx.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'sync_rows'")) return;
  for (let after = ""; ; ) {
    const paths = [...(await still())].map((f) => `$.${f}`);
    if (paths.length === 0) return;
    const last = tx.get<{ id: string | null }>(
      "SELECT max(id) AS id FROM (SELECT id FROM sync_rows WHERE entity = ? AND id > ? ORDER BY id LIMIT 300)",
      type,
      after,
    )?.id;
    if (typeof last !== "string") return;
    const old = oldRows(bound);
    tx.run(
      `UPDATE sync_rows SET fields = json_remove(fields, ${paths.map(() => "?").join(", ")}) WHERE entity = ? AND id > ? AND id <= ? AND (${paths.map(() => "json_type(fields, ?) IS NOT NULL").join(" OR ")})${old.sql ? ` AND id IN (SELECT id FROM rt_${type} WHERE 1${old.sql})` : ""}`,
      ...paths,
      type,
      after,
      last,
      ...paths,
      ...old.args,
    );
    after = last;
    await turn();
  }
}

/** Take the plaintext of `fields` out of every copy the store kept, in one pass. Safe to run twice; what is gone stays gone. `still(f)` says whether a field is still to be cleaned (it may have come back). */
export async function cleanFields(
  deps: SchemaDeps,
  type: string,
  fields: readonly string[],
  still: () => Promise<ReadonlySet<string>> = async () => new Set(fields),
  bound: Bound = {},
): Promise<{ events: number }> {
  const host = deps.host;
  const { tx } = deps;
  const turn = turns(5); // a unit of work, not a turn (the shared UNIT_MS): the purge of 5,000 records read 106 ms in CI against its limit of 100
  let erased = 0;
  let upTo = 0; // the last change of this type written before the delete
  let live = await still();
  if (live.size === 0) return { events: 0 };
  host?.store.db.exec("PRAGMA secure_delete = ON");
  // the rows first: a drop leaves a record in the trash with the value in it, and it would be written into the log again below (and be readable after a restore)
  // a type made again has a table of new records only, and purgeDeadType takes the old ids out of the device copies
  const hasRows = bound.until === undefined || (await allDefs(deps)).get(type)?.fields.some((f) => live.has(f.key)) === true;
  if (hasRows) {
    live = await stripRows(deps, type, live, still, turn, bound);
    if (live.size === 0) return { events: 0 };
    await stripSynced(deps, type, still, turn, bound);
  }
  const rebased = new Set<string>();
  if (host) {
    const dec = new TextDecoder();
    for (let after = 0; ; ) {
      const page = host.store.read({ after, limit: PAGE, entity: type });
      if (page.length === 0) break;
      const found: Array<{ seq: number; id: string | null; p: Record<string, unknown>; e: (typeof page)[number] }> = [];
      for (const e of page) {
        await turn();
        if (bound.until === undefined || e.at <= bound.until) upTo = e.seq;
        // a rebased event holds a whole row as it was when it was written: an old one keeps the values of a field that was live then
        if ((e.type !== "record.created" && e.type !== "record.updated" && e.type !== "record.rebased" && e.type !== "record.redacted" && e.type !== "sync.row") || isErased(e))
          continue;
        let p: Record<string, unknown>;
        try {
          p = JSON.parse(dec.decode(e.payload)) as Record<string, unknown>;
        } catch {
          continue;
        }
        // a copy written by an earlier purge is as old as the entry it replaces: it can hold a value from before the name was used again
        const at = e.type === "record.redacted" && typeof p["at"] === "number" ? p["at"] : e.at;
        if (bound.until !== undefined && at > bound.until) continue;
        if (holdsAny(p, type, live)) found.push({ seq: e.seq, id: typeof p["id"] === "string" ? p["id"] : null, p, e });
      }
      // the rows of this page are written again BEFORE their old events go: a stop in between leaves the old events, and the page is read again
      for (const f of found) {
        if (f.id === null || rebased.has(f.id)) continue;
        rebased.add(f.id);
        // a dropped type has no table: its rows are not written again (there is no row to rebuild)
        let row:
          | { version: number; created_at: number; updated_at: number; deleted_at: number | null; data: string }
          | undefined;
        try {
          row = tx.get<{
            version: number;
            created_at: number;
            updated_at: number;
            deleted_at: number | null;
            data: string;
          }>(`SELECT version, created_at, updated_at, deleted_at, data FROM rt_${type} WHERE id = ?`, f.id);
        } catch (e) {
          if (!/no such table/i.test(e instanceof Error ? e.message : String(e))) throw e; // any other failure stops the page before its events are erased
          row = undefined;
        }
        if (!row) continue;
        host.append({
          type: "record.rebased",
          sv: 1,
          trace_id: "5ea1".repeat(8),
          actor: "svc_records",
          vis: "space",
          entity: type,
          entity_id: f.id,
          payload: {
            type,
            id: f.id,
            data: JSON.parse(row.data),
            version: row.version,
            created_at: row.created_at,
            updated_at: row.updated_at,
            deleted_at: row.deleted_at,
          },
        });
        await turn();
      }
      // each entry's history is written again without the deleted values, BEFORE the entry is emptied
      for (const f of found) {
        if (f.e.type === "record.rebased" || f.id === null || !tx.get(`SELECT 1 AS x FROM sqlite_master WHERE name = ?`, `rt_${type}`)) continue;
        // the page was read before this turn: a record deleted for good since then is not written again (one in the Trash still has its row)
        if (!tx.get(`SELECT 1 AS x FROM rt_${type} WHERE id = ?`, f.id)) continue;
        host.append({
          type: "record.redacted",
          sv: 1,
          trace_id: "5ea1".repeat(8),
          // under the writer's name, so erasing a person reaches this copy too
          actor: f.e.actor,
          ...(f.e.on_behalf !== undefined ? { on_behalf: f.e.on_behalf } : {}),
          vis: f.e.vis,
          label: f.e.label,
          entity: type,
          entity_id: f.id,
          payload: { ...without(f.p, live), at: typeof f.p["at"] === "number" ? f.p["at"] : f.e.at, of: typeof f.p["of"] === "number" ? f.p["of"] : f.seq },
        });
        await turn();
      }
      // a field that came back while the pass ran is no longer cleaned (the pages already done kept their rows as they are)
      live = await still();
      if (live.size === 0) break;
      // only the events that hold a field that is still to be cleaned (one of several may have come back since the page was read)
      for (const f of found) {
        if (!holdsAny(f.p, type, live)) continue;
        host.store.erase(f.seq);
        erased++;
        await turn();
      }
      after = page[page.length - 1]!.seq;
      await new Promise<void>((resolve) => setImmediate(resolve));
      if (page.length < PAGE) break;
    }
  }
  const names = [...live];
  if (names.length > 0) {
    // counts are kept by their filter, so a key can hold a value (a cache: it is counted again when asked)
    if (tx.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'qx_counts'"))
      tx.run("DELETE FROM qx_counts WHERE type = ?", type);
    // what a merge kept to put the surviving record back
    if (tx.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'qm_merges'"))
      tx.run(
        `UPDATE qm_merges SET before = json_remove(before, ${names.map(() => "?").join(", ")}) WHERE type = ? AND created_at <= ?`,
        ...names.map((f) => `$.${f}`),
        type,
        bound.until ?? Number.MAX_SAFE_INTEGER,
      );
    // a saved view written under the name since is its own
    blankViewValues(deps, type, live, bound.until);
    // the sync change feed copied the fields, also for events that carry none themselves (a restore); its rows stay, so a device's cursor still lands
    if (upTo && tx.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'sync_changes'")) {
      const cut = names.map((f) => `$.${f}`);
      const first = tx.get<{ seq: number | null }>("SELECT min(seq) AS seq FROM sync_changes WHERE entity = ?", type)?.seq;
      for (let from = (first ?? upTo + 1) - 1; from < upTo; from += 2000) {
        tx.run(
          `UPDATE sync_changes SET fields = json_remove(fields, ${cut.map(() => "?").join(", ")}) WHERE seq > ? AND seq <= ? AND +entity = ? AND (${cut.map(() => "json_type(fields, ?) IS NOT NULL").join(" OR ")})`,
          ...cut,
          from,
          Math.min(from + 2000, upTo),
          type,
          ...cut,
        );
        await turn();
      }
    }
    // the change feed keeps what a row was before and after each change
    const paths = names.map((f) => `$.${f}`);
    const marks = paths.map(() => "?").join(", ");
    // in slices of 300 change rows by cursor, the loop given back between them (one statement over a big type holds it for a long stretch)
    const range = tx.get<{ lo: number | null; hi: number | null }>(
      "SELECT min(cursor) AS lo, max(cursor) AS hi FROM rs_changes WHERE type = ?",
      type,
    );
    if (range && range.lo !== null && range.hi !== null)
      for (let from = range.lo - 1; from < range.hi; from += 300) {
        tx.run(
          `UPDATE rs_changes SET before = CASE WHEN before IS NULL THEN NULL ELSE json_remove(before, ${marks}) END, after = CASE WHEN after IS NULL THEN NULL ELSE json_remove(after, ${marks}) END WHERE type = ? AND cursor > ? AND cursor <= ? AND at <= ?`,
          ...paths,
          ...paths,
          type,
          from,
          from + 300,
          bound.until ?? Number.MAX_SAFE_INTEGER,
        );
        await turn();
      }
    try {
      // the per-field history of a lost edit, 500 rows at a time
      const marksN = names.map(() => "?").join(",");
      for (let guard = 0; guard < 100_000; guard++) {
        const r = tx.run(
          `DELETE FROM records_field_history WHERE rowid IN (SELECT rowid FROM records_field_history WHERE type = ? AND field IN (${marksN}) AND hlc <= ? LIMIT 500)`,
          type,
          ...names,
          // an hlc starts with its time, 12 hex digits
          bound.until === undefined ? "~" : `${bound.until.toString(16).padStart(12, "0")}~`,
        );
        if (!r || (r as { changes?: number }).changes === 0 || (r as { changes?: number }).changes === undefined) break;
        await turn();
      }
    } catch (e) {
      // the records tables are not on this store; any other failure keeps the entry in Trash for the next run
      if (!/no such table/i.test(e instanceof Error ? e.message : String(e))) throw e;
    }
    // the copies only the host reaches, once for the whole set
    const v = schemaVault() as {
      scrubField?(t: string, f: string): Promise<void>;
      scrubFields?(t: string, f: readonly string[], until?: number): Promise<void>;
    } | null;
    if (v?.scrubFields) await v.scrubFields(type, names, bound.until);
    else for (const f of names) await v?.scrubField?.(type, f);
  }
  return { events: erased };
}

/** The fields of an entry that are still to be cleaned now: none when this entry was restored. `bound` is set when the field is back in the type (or the type was made again), or another entry of it is still inside its window. */
/** The fields a dropped type had. A payload that does not parse names none. */
function droppedFields(payload: string): Array<{ key?: unknown }> {
  try {
    return (JSON.parse(payload) as { def?: { fields?: Array<{ key?: unknown }> } }).def?.fields ?? [];
  } catch (e) {
    if (e instanceof SyntaxError) return [];
    throw e;
  }
}

async function stillToClean(deps: SchemaDeps, row: TrashRow, now: number, bound: Bound): Promise<Set<string>> {
  const { tx } = deps;
  const own = tx.get<{ restored_at: number | null }>("SELECT restored_at FROM sc_trash WHERE id = ?", row.id);
  if (!own || own.restored_at !== null) return new Set();
  const current = (await allDefs(deps)).get(row.type);
  let reused: boolean;
  let out: Set<string>;
  if (row.field !== null) {
    const back = current?.fields.some((f) => f.key === row.field) ?? false;
    const other =
      (tx.get<{ n: number }>(
        "SELECT count(*) AS n FROM sc_trash WHERE type = ? AND field = ? AND id <> ? AND restored_at IS NULL AND expires_at > ?",
        row.type,
        row.field,
        row.id,
        now,
      )?.n ?? 0) > 0;
    reused = back || other;
    out = new Set([row.field]);
  } else {
    // a dropped type: every field it had
    reused = current !== undefined;
    out = new Set();
    for (const f of droppedFields(row.payload)) {
      if (typeof f.key !== "string") continue;
      out.add(f.key);
      for (const old of formerNames(tx, row.type, f.key, row.dropped_at)) out.add(old.name);
    }
  }
  // no name of its own for a dropped type: only the type being made again counts
  if (reused) bound.until = untilTaken(deps, row.type, row.field ?? "", row.dropped_at) ?? row.dropped_at;
  return out;
}

/** The names the deleted field had before. Each is cleaned up to the moment it was taken again, so what the new holder of a name wrote stays. */
async function cleanFormerNames(deps: SchemaDeps, row: TrashRow & { field: string }): Promise<void> {
  const { tx } = deps;
  for (const old of formerNames(tx, row.type, row.field, row.dropped_at)) {
    const bound: Bound = {};
    const still = async (): Promise<Set<string>> => {
      if (!tx.get("SELECT 1 AS x FROM sc_trash WHERE id = ? AND restored_at IS NULL", row.id)) return new Set();
      const until = untilTaken(deps, row.type, old.name, old.at);
      if (until !== undefined) bound.until = until;
      return new Set([old.name]);
    };
    if ((await still()).size > 0) await cleanFields(deps, row.type, [old.name], still, bound);
  }
}

/** Sealing a renamed field: the older copies are under its first names, which no later step would look at. */
export async function cleanSealedNames(deps: SchemaDeps, type: string, field: string): Promise<void> {
  for (const old of formerNames(deps.tx, type, field, nowOf(deps))) {
    const bound: Bound = {};
    const until = untilTaken(deps, type, old.name, old.at);
    if (until !== undefined) bound.until = until;
    await cleanFields(deps, type, [old.name], undefined, bound);
    // and what a change of kind kept in Trash while the field had that name: a later field of that name could bring it back in the open. An older field's entry is left
    // a field deleted in the very change that gave this one the name is the older field
    const taken = takenAt(deps.tx, type, old.name, old.at);
    deps.tx.run("DELETE FROM sc_trash WHERE type = ? AND field = ? AND dropped_at BETWEEN ? AND ? AND NOT (dropped_at = ? AND json_extract(payload, '$.kind') = 'drop')", type, old.name, taken, old.at, taken);
  }
}

/** Whether a type of this name was dropped again later and can still be restored. Cleaning the older entry now would reach into what that restore brings back: the two share the name in every copy. */
function newerDropRestorable(deps: SchemaDeps, row: TrashRow, now: number): boolean {
  return (
    deps.tx.get(
      "SELECT 1 AS x FROM sc_trash WHERE type = ? AND field IS NULL AND id > ? AND restored_at IS NULL AND expires_at > ? LIMIT 1",
      row.type,
      row.id,
      now,
    ) !== undefined
  );
}

/** Purge the next expired Trash entry that no legal hold and no newer drop keeps, after the entry `after`. Answers its id, or null when there is none left. A held one stays as it is and is asked about again at the next run. */
export async function purgeExpiredTrash(deps: SchemaDeps, ctx: HoldAsker, after = 0, picked?: (id: number) => void): Promise<number | null> {
  const { tx } = deps;
  const now = nowOf(deps);
  if (tidyRestored(deps)) await settle(deps);
  let row: TrashRow | undefined;
  for (let at = after; ; at = row.id) {
    row = tx.get<TrashRow>(
      "SELECT id, type, field, payload, dropped_at FROM sc_trash WHERE restored_at IS NULL AND expires_at <= ? AND id > ? ORDER BY id LIMIT 1",
      now,
      at,
    );
    if (!row) return null;
    if (!newerDropRestorable(deps, row, now) && !(await typeHeld(deps, ctx, row.type, recordsIn(row.payload)))) break;
  }
  picked?.(row.id);
  // what could not be put back: the field is in use, so only this copy goes
  if ((JSON.parse(row.payload) as { kind?: string }).kind === "kept") {
    tx.run("DELETE FROM sc_trash WHERE id = ?", row.id);
    await settle(deps);
    return row.id;
  }
  const bound: Bound = {};
  const first = await stillToClean(deps, row, now, bound);
  if (first.size > 0) await cleanFields(deps, row.type, [...first], () => stillToClean(deps, row, now, bound), bound);
  if (row.field === null) await purgeDeadType(deps, row.type, turns(5));
  else await cleanFormerNames(deps, { ...row, field: row.field });
  // written down before the entry goes: a stop before the cleaning ends is picked up by the next run
  if (deps.host) owe(deps, row.type, 0);
  // by id only, and only while the entry is still ours: a newer drop of the same field is another entry, a restore leaves its mark
  tx.run("DELETE FROM sc_trash WHERE id = ? AND restored_at IS NULL", row.id);
  // the Trash entry held the values too: the pages it freed are zeroed as well
  await settle(deps);
  return row.id;
}

/** Expired entries one after the other until the time budget is spent; the next tick takes the rest. */
export async function purgeAllExpired(deps: SchemaDeps, ctx: HoldAsker, budgetMs = 2_000): Promise<number> {
  await cleanLeftovers(deps);
  const t0 = performance.now();
  let n = 0;
  // an entry that cannot be cleaned is stepped over, so it holds up no other; the run still reports it at the end
  const failed: unknown[] = [];
  for (let after = 0; performance.now() - t0 < budgetMs; ) {
    let picked = after;
    try {
      const id = await purgeExpiredTrash(deps, ctx, after, (at) => (picked = at));
      if (id === null) break;
      after = id;
      n++;
    } catch (e) {
      if (picked === after) throw e;
      after = picked;
      failed.push(e);
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  if (failed.length) throw failed[0];
  return n;
}
