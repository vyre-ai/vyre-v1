// records.create / update / delete / restore. API callers pass baseVersion and get version_conflict.
// Sync merges by field clock in impl.ts and does not come through baseVersion.
import { mintRecordId } from "../ids.ts";
import { ERROR_CODES, VyreErr } from "../../../packages/contracts/src/errors.ts";
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import type { ErrorCode, EventName, NextStep, VyreError } from "../../../packages/contracts/src/types.ts";
import { StoreError } from "../../../kernel/src/store/types.ts";
import { recordWriter } from "../../../kernel/src/store/records.ts";
import { callerStamp } from "./merge.ts";
import { ownKey } from "../../../lib/own-key.ts";
import type { RepeatKeys } from "./repeat-key.ts";
import type { Store, StoredRecord } from "../../../kernel/src/store/types.ts";

/** The part of the host Ctx these handlers read. A test passes a small object; the host passes the full Ctx. */
export interface WriteCtx {
  trace: Ctx["trace"];
  emit: (name: EventName, subject: string, payload: Record<string, unknown>) => unknown;
  /** On a nested call: the capability whose handler made it (the pipeline sets it, a caller cannot). */
  callerCap?: string | undefined;
  /** Who sent it, and for whom: a repeat key is theirs alone. */
  principal?: { id: string } | undefined;
  actingFor?: string | undefined;
}

/** Whose own moves may be quiet (no Automation starts for them): the Journey migration, and the job that puts right which folder a project names. Everyone else, a person, an agent, a script or an Automation's step, is refused. */
const QUIET_BY = /^(journeys\.|host\.hook\.periodic\.projects\.folder_backfill$)/;

export interface RecordRow {
  id: string;
  type: string;
  version: number;
  label: number;
  fields: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
  holds: number;
}

export interface WriteDeps {
  store: Store;
  repeats: RepeatKeys;
  meta: (type: string, id: string) => { label: number; holds: number };
}

export interface WriteHandlers {
  "records.create"(
    ctx: WriteCtx,
    input: { type: string; fields: Record<string, unknown>; idempotencyKey?: string },
  ): Promise<{ record: RecordRow }>;
  "records.update"(
    ctx: WriteCtx,
    input: { type: string; recordId: string; patch: Record<string, unknown>; baseVersion?: number; quiet?: boolean },
  ): Promise<{ record: RecordRow }>;
  "records.delete"(ctx: WriteCtx, input: { type: string; recordId: string }): Promise<{ deleted: boolean }>;
  "records.restore"(ctx: WriteCtx, input: { type: string; recordId: string }): Promise<{ record: RecordRow }>;
}

/** Why a write was refused beyond the Store codes: the host maps each to its catalogue code. */
export type RecordsReason = "write_once" | "protected" | "on_hold" | "stage_gate";

export class RecordsError extends StoreError {
  reason: RecordsReason;
  /** For a stage gate: the fields still empty and the stage the record was going to. */
  details?: Record<string, unknown>;
  constructor(reason: RecordsReason, message: string, details?: Record<string, unknown>) {
    super("invalid", message);
    this.name = "RecordsError";
    this.reason = reason;
    if (details) this.details = details;
  }
}

const NEXT: Record<NextStep["kind"], string> = {
  retry: "Try again",
  switch_model: "Switch model",
  use_backup_key: "Use the backup key",
  ask_access: "Ask for access",
  open_settings: "Open settings",
  reconnect: "Reconnect",
  edit_input: "Fix the input",
  wait: "Wait a moment",
  contact_admin: "Contact an admin",
  report: "Report a problem",
};

export function fail(ctx: WriteCtx, code: ErrorCode, message: string, details?: Record<string, unknown>): never {
  const def = ERROR_CODES.find((e) => e.code === code) ?? ERROR_CODES.find((e) => e.code === "internal.unexpected");
  if (!def) throw new Error("error catalogue is empty");
  const error: VyreError = {
    code: def.code,
    message,
    retryable: def.retryable,
    traceId: ctx.trace.traceId,
    next: def.next.map((kind) => ({ kind, label: NEXT[kind] })),
  };
  if (details) error.details = details;
  throw new VyreErr(error);
}

/** Turn a store refusal into the catalogue error the caller sees. Anything else passes through. */
export function mapError(ctx: WriteCtx, e: unknown): never {
  if (e instanceof RecordsError) {
    if (e.reason === "on_hold") fail(ctx, "permission.on_hold", e.message);
    if (e.reason === "stage_gate") fail(ctx, "validation.precondition_failed", e.message, e.details);
    fail(ctx, "validation.field_locked", e.message);
  }
  if (e instanceof StoreError) {
    if (e.code === "version_conflict") fail(ctx, "validation.version_conflict", e.message);
    if (e.code === "not_found") fail(ctx, "validation.not_found", e.message);
    if (e.code === "unique_violation") fail(ctx, "validation.duplicate", e.message);
    fail(ctx, "validation.bad_input", e.message, { reason: e.code });
  }
  throw e;
}

async function guard<T>(ctx: WriteCtx, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    return mapError(ctx, e);
  }
}

const subject = (id: string): string => `record/${id}`;

export function toRow(r: StoredRecord, meta: { label: number; holds: number }): RecordRow {
  return {
    id: r.id,
    type: r.type,
    version: r.version,
    label: meta.label,
    fields: { ...r.data },
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    holds: meta.holds,
    ...(r.deleted_at !== undefined ? { deletedAt: r.deleted_at } : {}),
  };
}

/** Values of the changed fields as stored (sealed fields are references, never plaintext), null for a removed field. */
function changed(keys: string[], data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null;
  return out;
}

/** Previous values of the same fields; a field that did not exist is left out. */
function before(keys: string[], data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (Object.prototype.hasOwnProperty.call(data, k)) out[k] = data[k];
  return out;
}

export function createWriteHandlers(deps: WriteDeps): WriteHandlers {
  return {
    "records.create": (ctx, input) =>
      guard(ctx, async () => {
        const make = async (id: string): Promise<{ record: RecordRow }> => {
          const writer = recordWriter.getStore();
          if (writer) writer.announce = callerStamp(ctx); // announced below by record.created (see host/src/daemon/record-announce.ts)
          const rec = await deps.store.create(input.type, id, input.fields);
          ctx.emit("record.created", subject(rec.id), { recordId: rec.id, type: rec.type, fields: { ...rec.data } });
          return { record: toRow(rec, deps.meta(rec.type, rec.id)) };
        };
        if (input.idempotencyKey === undefined) return make(mintRecordId());
        if (!ctx.principal) throw new Error("a repeat key without a sender");
        const key = ownKey({ principal: ctx.principal, actingFor: ctx.actingFor }, `${input.type} ${input.idempotencyKey}`);
        return deps.repeats.alone(key, async () => {
          const id = deps.repeats.idFor(key);
          const have = await deps.store.get(input.type, id, { include_deleted: true });
          if (have && have.deleted_at === undefined) return { record: toRow(have, deps.meta(have.type, have.id)) };
          return make(have ? deps.repeats.renew(key) : id);
        });
      }),
    "records.update": (ctx, input) =>
      guard(ctx, async () => {
        if (input.quiet === true && !(ctx.callerCap !== undefined && QUIET_BY.test(ctx.callerCap)))
          fail(
            ctx,
            "validation.bad_input",
            "A write cannot ask to be quiet: only the server's own moves do. Ordinary edits start the Automations that watch them.",
            { reason: "quiet_not_allowed" },
          );
        let base = input.baseVersion;
        if (base === undefined) {
          const cur = await deps.store.get(input.type, input.recordId);
          if (!cur) throw new StoreError("not_found", `no ${input.type} ${input.recordId}`);
          base = cur.version;
        }
        const prior = await deps.store.get(input.type, input.recordId);
        const rec = await deps.store.update(input.type, input.recordId, input.patch, base);
        const keys = Object.keys(input.patch);
        // the store answers the same version when the patch changed nothing: that is no write, so no event
        if (prior && rec.version === prior.version) return { record: toRow(rec, deps.meta(rec.type, rec.id)) };
        ctx.emit("record.updated", subject(rec.id), {
          recordId: rec.id,
          type: rec.type,
          fields: changed(keys, rec.data),
          prev: before(keys, prior?.data ?? {}),
          version: rec.version,
          // a system move (QUIET_BY) says so: Automations do not start for it
          ...(input.quiet === true ? { quiet: true } : {}),
        });
        return { record: toRow(rec, deps.meta(rec.type, rec.id)) };
      }),
    "records.delete": (ctx, input) =>
      guard(ctx, async () => {
        const cur = await deps.store.get(input.type, input.recordId);
        if (!cur) throw new StoreError("not_found", `no ${input.type} ${input.recordId}`);
        await deps.store.remove(input.type, input.recordId, cur.version);
        ctx.emit("record.deleted", subject(input.recordId), {
          recordId: input.recordId,
          type: input.type,
          prev: { ...cur.data },
        });
        return { deleted: true };
      }),
    "records.restore": (ctx, input) =>
      guard(ctx, async () => {
        const rec = await deps.store.restore(input.type, input.recordId);
        ctx.emit("record.restored", subject(rec.id), { recordId: rec.id, type: rec.type });
        return { record: toRow(rec, deps.meta(rec.type, rec.id)) };
      }),
  };
}
