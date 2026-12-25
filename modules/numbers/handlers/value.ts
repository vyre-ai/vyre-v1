// The number itself, and the numbers a person types in.
import { countRule, dayOf } from "./count.ts";
import { asker, codeOf, ensure, inForce, keyOf, opens, insider, managesSpace, removed, meaningOf, one, raise, requireAsker, seesMeanings } from "../projections.ts";
import { validZone } from "../../../lib/zones.ts";
import type { NumbersCtx } from "../projections.ts";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CHANGED = "The list or a field this number is counted from has changed. Its meaning needs a new look.";
const realDay = (d: string): boolean => DAY.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d);
/** The company's time zone: a day is its day, not London's. */
async function companyZone(ctx: NumbersCtx): Promise<string> {
  const got = (await ctx.call("spaces.get", {})) as { space?: { timezone?: unknown } } | undefined;
  const zone = got?.space?.timezone;
  return validZone(zone) ? zone : "UTC";
}
function checkDays(ctx: NumbersCtx, ...days: Array<string | undefined>): void {
  for (const d of days)
    if (d !== undefined && !realDay(d)) raise(ctx, "validation.precondition_failed", `"${d}" is not a day. Write it as 2026-12-01.`);
}

export async function value(ctx: NumbersCtx, input: { name: string; from?: string; to?: string; mine?: boolean }) {
  ensure(ctx.db);
  checkDays(ctx, input.from, input.to);
  if (input.from !== undefined && input.to !== undefined && input.to < input.from)
    raise(ctx, "validation.precondition_failed", "This period ends before it starts.");
  const zone = await companyZone(ctx);
  const today = dayOf(ctx.now(), zone);
  const key = keyOf(input.name);
  const own = input.mine ? one(ctx.db, "SELECT * FROM numbers_personal WHERE key = ? AND person = ?", key, asker(ctx)) : undefined;
  const row = own ?? (seesMeanings(ctx) ? inForce(ctx.db, key) : undefined);
  if (!row) {
    // a guest hears nothing of what is waiting
    const waiting = insider(ctx) && one(ctx.db, "SELECT name FROM numbers_suggestion WHERE key = ?", key);
    return waiting
      ? { known: false, why: `What "${input.name.trim()}" means is waiting for an admin to approve it.` }
      : { known: false, ask: `I don't know "${input.name.trim()}" yet. Where does this number live?` };
  }
  const { sentence, rule } = meaningOf(row);
  const which = {
    meaning: own ? ("yours" as const) : ("company" as const),
    ...(own ? {} : { version: Number(row["version"]) }),
  };
  const gone = await removed(ctx, rule);
  const closed = { known: false, why: gone ? CHANGED : "You may not see the list this number is counted from.", ...which };
  if (!(await opens(ctx, rule))) return closed;
  const says = { ...which, sentence };
  if (gone) return { known: false, why: CHANGED, ...says };
  if (rule.kind === "typed") {
    const to = input.to ?? today;
    const r = one(
      ctx.db,
      "SELECT day, value FROM numbers_reading WHERE key = ? AND day <= ? AND day >= ? ORDER BY day DESC, id DESC LIMIT 1",
      key,
      to,
      input.from ?? "0000-00-00",
    );
    return r
      ? { known: true, value: Number(r["value"]), asOf: String(r["day"]), ...says }
      : { known: false, ask: `Nobody has typed "${input.name.trim()}" in for that time. What was it?`, ...says };
  }
  // a list shows what is in it now: how many there were on an earlier day is not something it can say
  if (rule.by === undefined && input.to !== undefined && input.to < today)
    return { known: false, why: "This is counted as it stands today, so there is no figure for an earlier day.", ...says };
  try {
    const counted = await countRule(ctx, rule, zone, input.from, input.to);
    return { ...counted, ...says };
  } catch (e) {
    const code = codeOf(e);
    if (code.startsWith("permission.")) return closed;
    if (code.startsWith("validation."))
      return { known: false, why: CHANGED, ...says };
    throw e;
  }
}

export async function typeIn(ctx: NumbersCtx, input: { name: string; value: number; on?: string }) {
  ensure(ctx.db);
  const person = await requireAsker(ctx, "Only a person, or their agent when they ask, can type a number in.");
  checkDays(ctx, input.on);
  const key = keyOf(input.name);
  const row = inForce(ctx.db, key);
  if (!row || meaningOf(row).rule.kind !== "typed")
    return raise(ctx, "validation.precondition_failed", "This number is not one a person types in.");
  const keeper = meaningOf(row).keeper;
  if (keeper !== person && !managesSpace(ctx))
    return raise(ctx, "permission.no_grant", "Only who keeps this number, or an admin, can type it in.");
  const today = dayOf(ctx.now(), await companyZone(ctx));
  const day = input.on ?? today;
  if (day > today) return raise(ctx, "validation.precondition_failed", "That day has not happened yet.");
  ctx.db.run(
    "INSERT INTO numbers_reading (key, day, value, by_id, at) VALUES (?, ?, ?, ?, ?)",
    key,
    day,
    input.value,
    person,
    ctx.now(),
  );
  ctx.emit("numbers.typed", key, { name: key });
  return { ok: true };
}
