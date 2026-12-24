// A save carries only the fields it wrote. A condition on another field needs that field as it was at that save, or "won and belongs to Lena" does not start when only the stage is saved.
import type { LoggedEvent } from "./triggers.ts";
import type { AutoCtx, TriggerRef } from "../projections.ts";

const isRec = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** Every field some record condition looks at. */
export function conditionKeys(refs: readonly TriggerRef[]): string[] {
  const keys = refs.flatMap((r) => {
    const where = r.key === "record_change" && isRec(r.filter) ? r.filter["where"] : undefined;
    return isRec(where) ? Object.keys(where) : [];
  });
  return [...new Set(keys)];
}

/** The record as it stood right after one save. Nothing when that can not be told: better no start than one judged on a later save's values. */
async function asSaved(ctx: AutoCtx, type: string, recordId: string, version: number): Promise<Record<string, unknown> | undefined> {
  const at = ((await ctx.call!("records.versions", { type, recordId }).catch(() => null)) as { versions?: { n: number; at: number }[] } | null)?.versions?.find((v) => v.n === version)?.at;
  if (at === undefined) return undefined;
  const got = (await ctx.call!("records.as_of", { type, recordId, at }).catch(() => null)) as { record?: { fields?: unknown; version?: unknown } } | null;
  return got?.record?.version === version && isRec(got.record.fields) ? got.record.fields : undefined;
}

/**
 * The event with the fields it did not write added, the same before and after (so they never count as changed), as they were at that save. A record that can not be read leaves the event as it is.
 * Cut what comes back to what the person may see before using it.
 */
export async function whole(
  ctx: AutoCtx,
  ev: LoggedEvent,
  keys: readonly string[],
  read: (type: string, recordId: string) => Promise<unknown>,
): Promise<LoggedEvent> {
  const p = ev.payload;
  const { type, recordId, version } = p;
  if (ev.type !== "record.updated" || typeof type !== "string" || typeof recordId !== "string" || !ctx.call) return ev;
  const written = isRec(p["fields"]) ? p["fields"] : {};
  const missing = keys.filter((k) => !Object.prototype.hasOwnProperty.call(written, k));
  if (!missing.length) return ev;
  const got = (await read(type, recordId)) as { record?: { fields?: unknown; version?: unknown } } | null;
  if (!isRec(got?.record?.fields)) return ev;
  const at = typeof version === "number" && got.record.version !== version ? await asSaved(ctx, type, recordId, version) : got.record.fields;
  if (!at) return ev;
  const then: Record<string, unknown> = {};
  for (const k of missing) if (at[k] !== undefined) then[k] = at[k];
  return { ...ev, payload: { ...p, fields: { ...written, ...then }, prev: { ...(isRec(p["prev"]) ? p["prev"] : {}), ...then } } };
}
