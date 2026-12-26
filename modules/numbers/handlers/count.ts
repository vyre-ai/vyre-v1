// The number from a list, as the caller: what they may not open is not counted for them, and a part of a total is never handed out as the total.
import type { NumbersCtx, Rule } from "../projections.ts";
import { dayIn, instantOf } from "../../../lib/zones.ts";

export type Counted = { known: true; value: number; currency?: string } | { known: false; why: string };

const PAGE = 500;
const MOST = 20_000;
const DAY_MS = 86_400_000;
const shift = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** The calendar day an instant falls on in a zone, as 2026-12-01. */
export const dayOf = (at: number, zone: string): string => new Date(dayIn(at, zone) * DAY_MS).toISOString().slice(0, 10);

/** The day a stored date or time belongs to for the company. A time with no zone of its own is read on the company's clock. */
function companyDay(value: unknown, zone: string): string | undefined {
  if (typeof value !== "string") return undefined;
  if (value.length === 10) return value;
  const at = /(Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : instantOf(value, zone);
  return at === null || Number.isNaN(at) ? undefined : dayOf(at, zone);
}

// The list compares times as text, so it is asked for two days more on each side (no zone is further off than that) and the exact days are picked here.
function filterFor(rule: Rule, from?: string, to?: string, also?: unknown): unknown {
  const parts: unknown[] = [];
  if (rule.filter !== undefined) parts.push(rule.filter);
  // past either end of the calendar there is no four-digit day to ask for, and none is needed
  const bound = (op: "gte" | "lt", day: string): void => {
    if (/^\d{4}-/.test(day)) parts.push({ field: rule.by, op, value: day });
  };
  if (rule.by !== undefined && from !== undefined) bound("gte", shift(from, -2));
  if (rule.by !== undefined && to !== undefined) bound("lt", shift(to, 3));
  if (also !== undefined) parts.push(also);
  return parts.length === 0 ? undefined : parts.length === 1 ? parts[0] : { and: parts };
}

async function countRows(ctx: NumbersCtx, type: string, filter: unknown): Promise<{ rows?: number; partial: boolean }> {
  const out = (await ctx.call("records.counts", { type, ...(filter !== undefined ? { filter } : {}) })) as {
    count?: unknown;
    partial?: unknown;
  };
  return { ...(typeof out?.count === "number" ? { rows: out.count } : {}), partial: out?.partial === true };
}

type Keep = (fields: Record<string, unknown>) => boolean;

/** Reads every row, and adds up (or counts) those that are kept. */
async function addUp(ctx: NumbersCtx, rule: Rule & { type: string }, filter: unknown, rows: number, keep: Keep): Promise<Counted> {
  if (rows > MOST) return { known: false, why: `There are more than ${MOST} rows to read, too many to do exactly.` };
  let total = 0;
  let read = 0;
  let currency: string | undefined;
  let cursor: string | undefined;
  do {
    const page = (await ctx.call("records.query", {
      type: rule.type,
      limit: PAGE,
      ...(filter !== undefined ? { filter } : {}),
      ...(cursor !== undefined ? { cursor } : {}),
    })) as { rows?: Array<{ fields?: Record<string, unknown> }>; next?: string };
    for (const r of page.rows ?? []) {
      read += 1;
      if (!keep(r.fields ?? {})) continue;
      if (rule.sum === undefined) {
        total += 1;
        continue;
      }
      const v = r.fields?.[rule.sum];
      const money = v !== null && typeof v === "object" ? (v as { amount?: unknown; currency?: unknown }) : undefined;
      const n = money ? money.amount : v;
      if (typeof n !== "number") return { known: false, why: "Some of the amounts are hidden from you, so there is no total." };
      if (money) {
        if (currency !== undefined && currency !== money.currency)
          return { known: false, why: "The amounts are in more than one currency, so they cannot be added up." };
        currency = String(money.currency);
      }
      total += n;
    }
    cursor = page.next;
  } while (cursor !== undefined && read <= MOST);
  if (read !== rows) return { known: false, why: "Some of the rows are hidden from you, so there is no total." };
  // money is kept to the cent; adding fractions drifts
  return { known: true, value: Math.round(total * 100) / 100, ...(currency !== undefined ? { currency } : {}) };
}

export async function countRule(ctx: NumbersCtx, rule: Rule, zone: string, from?: string, to?: string): Promise<Counted> {
  const type = rule.type!;
  const sum = rule.sum;
  const by = rule.by;
  const dated = by !== undefined && (from !== undefined || to !== undefined);
  const filter = filterFor(rule, from, to, sum !== undefined ? { field: sum, op: "notempty" } : undefined);
  const { rows, partial } = await countRows(ctx, type, filter);
  if (partial) return { known: false, why: "Some of this list is hidden from you, so there is no total." };
  if (rows === undefined) return { known: false, why: "The list did not give a count." };
  if (sum === undefined && !dated) return { known: true, value: rows };
  const keep: Keep = (fields) => {
    if (!dated) return true;
    const day = companyDay(fields[by], zone);
    return day !== undefined && (from === undefined || day >= from) && (to === undefined || day <= to);
  };
  return addUp(ctx, { ...rule, type }, filter, rows, keep);
}

const OPEN = ["todo", "doing", "in_review", "awaiting_approval"];

/** The open tasks of one person, counted as that person, so nobody gets a total of tasks they may not see. */
export async function countOwnTasks(ctx: NumbersCtx, person: string): Promise<Counted> {
  let value = 0;
  let cursor: string | undefined;
  do {
    const page = (await ctx.call("tasks.list", {
      scope: "all",
      assignee: { kind: "person", id: person },
      states: OPEN,
      includeSnoozed: true,
      limit: 100,
      ...(cursor !== undefined ? { cursor } : {}),
    })) as { tasks?: unknown[]; next?: string };
    value += page.tasks?.length ?? 0;
    cursor = page.next;
  } while (cursor !== undefined && value <= MOST);
  if (value > MOST) return { known: false, why: `There are more than ${MOST} open tasks, too many to count.` };
  return { known: true, value };
}
