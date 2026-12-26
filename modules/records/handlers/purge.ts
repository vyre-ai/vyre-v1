// records.purge and records.purge_trashed (governance; P-CC_39): hard-delete a record, which records.delete (Trash) does not.
// What goes: the row in its rt_<type> projection table and its field clocks, the change-feed rows (rs_changes keeps before and after values), and this module's own rows for it (field history with every old value,
// holds, version notes, row meta, form visit times, where each value came from, computed values, comments and their requests to agents). Relations to it in other records are left to the records that hold them.
// Delete for good means every copy: forget.ts takes the values out of the record store's log, its sync copies and its list counts, and governance.erase_records out of the Space log and kept answers.
// A restore of an older backup brings the row back and governance's tombstone replay purges it again, through here.
// DECISION: purge_trashed removes only records in Trash since before the cutoff, oldest first, a batch per call, and skips any record with a hold (records_holds), counting it.
import { heldAmong, onHold } from "../../../packages/contracts/src/legal-hold.ts";
import type { HoldItem } from "../../../packages/contracts/src/legal-hold.ts";
import type { ProjectionHost, Tx } from "../../../kernel/src/store/projection.ts";
import type { Store } from "../../../kernel/src/store/types.ts";
import { fieldMetaTable } from "../projections.ts";
import { forgetRecord, scrubStore } from "./forget.ts";
import type { WriteCtx } from "./write.ts";

const NAME = /^[a-z][a-z0-9_]{0,62}$/;
const DEFAULT_LIMIT = 500;
/** Who else keeps a copy: the search index, and the owner of the Space log and the kept answers. */
const ELSEWHERE = ["host.hook.call.search.forget_records", "host.hook.call.governance.erase_records"];

type PurgeCtx = WriteCtx & { trace: { traceId: string }; now(): number; call?(cap: string, input: unknown): Promise<unknown> };

export interface PurgeHandlers {
  "records.purge"(
    ctx: PurgeCtx,
    input: { type: string; recordId: string; idempotencyKey: string },
  ): Promise<{ erased: boolean }>;
  "records.purge_trashed"(
    ctx: PurgeCtx,
    input: { before: number; limit?: number; idempotencyKey: string },
  ): Promise<{ removed: number; more: boolean; skippedOnHold?: number }>;
}
/** Is this record on hold? Governance asks before it erases a person's data, so an erase does not stop half way. */
export interface HeldCall {
  "records.held"(ctx: PurgeCtx, input: { type: string; recordId: string }): Promise<{ held: boolean }>;
}

/** A Space without one of those modules (a Personal Space has fewer) has no hook to call. */
async function eraseElsewhere(ctx: PurgeCtx, records: { type: string; id: string }[]): Promise<void> {
  if (!ctx.call || records.length === 0) return;
  for (const hook of ELSEWHERE)
    try {
      await ctx.call(hook, { input: { records } });
    } catch (e) {
      if ((e as { error?: { code?: string } } | null)?.error?.code !== "validation.unknown_capability") throw e;
    }
}

/** The records as a hold sees them: a hold on a person also keeps the records they made or own. */
export function withMakers(tx: Pick<Tx, "get">, records: readonly { type: string; id: string }[]): HoldItem[] {
  const meta = hasTable(tx, "records_row_meta");
  return records.map((r) => {
    const made = meta ? tx.get<{ by: unknown }>("SELECT owner AS by FROM records_row_meta WHERE type = ? AND id = ?", r.type, r.id)?.by : null;
    const own =
      NAME.test(r.type) && hasTable(tx, `rt_${r.type}`)
        ? tx.get<{ by: unknown }>(`SELECT json_extract(data, '$.owner') AS by FROM rt_${r.type} WHERE id = ?`, r.id)?.by
        : null;
    return { id: r.id, under: [made, own].filter((v): v is string => typeof v === "string" && v !== "") };
  });
}

function hasTable(tx: Pick<Tx, "get">, name: string): boolean {
  return (
    tx.get<{ n: number }>("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?", name)?.n === 1
  );
}

/** This module's tables with one row or more per record, keyed by (type, id). A new one belongs here. */
const OWN_TABLES = [
  "records_field_history",
  "records_row_meta",
  "records_holds",
  "records_version_notes",
  "records_form_visits",
  "records_value_sources",
  "records_kept_writers",
  "records_computed",
];

/** Delete everything of one record this module and its projections keep. Returns false when no such row existed. */
function purgeRow(tx: Tx, type: string, id: string): boolean {
  const table = `rt_${type}`;
  if (!NAME.test(type) || !hasTable(tx, table)) return false;
  if (!tx.get<{ id: string }>(`SELECT id FROM ${table} WHERE id = ?`, id)) return false;
  tx.run(`DELETE FROM ${table} WHERE id = ?`, id);
  const fm = fieldMetaTable(type);
  if (hasTable(tx, fm)) tx.run(`DELETE FROM ${fm} WHERE id = ?`, id);
  tx.run("DELETE FROM rs_changes WHERE type = ? AND id = ?", type, id);
  if (hasTable(tx, "records_comment_agent") && hasTable(tx, "records_comment"))
    tx.run("DELETE FROM records_comment_agent WHERE comment_id IN (SELECT id FROM records_comment WHERE type = ? AND record_id = ?)", type, id);
  if (hasTable(tx, "records_comment")) tx.run("DELETE FROM records_comment WHERE type = ? AND record_id = ?", type, id);
  for (const t of OWN_TABLES)
    if (hasTable(tx, t)) tx.run(`DELETE FROM ${t} WHERE type = ? AND id = ?`, type, id);
  return true;
}

export function createPurgeHandlers(deps: { store: Store; tx: Tx; host?: ProjectionHost }): PurgeHandlers & HeldCall {
  const { tx, host } = deps;
  /** The records on hold: by a hold on the record here, or by one governance keeps. An Owner's written reason for one erase sets both aside. */
  const heldRecords = async (ctx: PurgeCtx, records: { type: string; id: string }[]): Promise<Set<string>> => {
    const { held, overridden } = await heldAmong(ctx, withMakers(tx, records));
    if (overridden) return new Set();
    const own = hasTable(tx, "records_holds")
      ? records.filter((r) => tx.get("SELECT id FROM records_holds WHERE type = ? AND id = ?", r.type, r.id))
      : [];
    return new Set([...held, ...own.map((r) => r.id)]);
  };
  const forget = (ctx: PurgeCtx, type: string, id: string): void => {
    if (host && NAME.test(type)) forgetRecord(host, tx, type, id, ctx.now());
  };
  return {
    async "records.held"(ctx, input) {
      return { held: (await heldRecords(ctx, [{ type: input.type, id: input.recordId }])).size > 0 };
    },
    async "records.purge"(ctx, input) {
      if ((await heldRecords(ctx, [{ type: input.type, id: input.recordId }])).size > 0) onHold(ctx, "record");
      forget(ctx, input.type, input.recordId);
      if (!purgeRow(tx, input.type, input.recordId)) return { erased: false };
      if (host) await scrubStore(host, tx, [input.type]);
      await eraseElsewhere(ctx, [{ type: input.type, id: input.recordId }]);
      ctx.emit("record.purged", `record/${input.recordId}`, { type: input.type, recordId: input.recordId });
      return { erased: true };
    },
    async "records.purge_trashed"(ctx, input) {
      const limit = input.limit ?? DEFAULT_LIMIT;
      const due: { type: string; id: string; at: number }[] = [];
      for (const def of await deps.store.types()) {
        if (!NAME.test(def.name) || !hasTable(tx, `rt_${def.name}`)) continue;
        for (const r of tx.all<{ id: string; deleted_at: number }>(
          `SELECT id, deleted_at FROM rt_${def.name} WHERE deleted_at IS NOT NULL AND deleted_at < ?`,
          input.before,
        ))
          due.push({ type: def.name, id: r.id, at: r.deleted_at });
      }
      due.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
      const held = await heldRecords(ctx, due);
      const gone: { type: string; id: string }[] = [];
      let removed = 0,
        skipped = 0,
        scanned = 0;
      for (const r of due) {
        if (removed >= limit) break;
        scanned++;
        if (held.has(r.id)) {
          skipped++;
          continue;
        }
        forget(ctx, r.type, r.id);
        if (purgeRow(tx, r.type, r.id)) {
          removed++;
          gone.push({ type: r.type, id: r.id });
        }
      }
      if (host && gone.length > 0) await scrubStore(host, tx, gone.map((r) => r.type));
      await eraseElsewhere(ctx, gone);
      const more = due.slice(scanned).length > 0;
      ctx.emit("records.trash_purged", `record/${removed}`, { removed });
      return { removed, more, ...(skipped ? { skippedOnHold: skipped } : {}) };
    },
  };
}
