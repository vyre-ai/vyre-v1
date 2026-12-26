// The number itself, and the numbers a person types in.
import { countOwnTasks, countRule, dayOf } from "./count.ts";
import { asker, codeOf, ensure, inForce, keyOf, opens, insider, managesSpace, removed, meaningOf, one, raise, requireAsker, seesMeanings } from "../projections.ts";
import { validZone } from "../../../lib/zones.ts";
import type { NumbersCtx, Row } from "../projections.ts";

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
  const personal = one(ctx.db, "SELECT * FROM numbers_personal WHERE key = ? AND person = ?", key, asker(ctx));
  const company = seesMeanings(ctx) ? inForce(ctx.db, key) : undefined;
  // your own meaning answers when you ask for it, and when the company has none
  const own = input.mine || !company ? personal : undefined;
  const row = own ?? company;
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
  if (rule.kind === "tasks" && !asker(ctx).startsWith("usr_"))
    return { known: false, why: "This is counted for each person, so it cannot be shown here.", ...says };
  try {
    const counted = rule.kind === "tasks" ? await countOwnTasks(ctx, asker(ctx)) : await countRule(ctx, rule, zone, input.from, input.to);
    return { ...counted, ...says };
  } catch (e) {
    const code = codeOf(e);
    if (code.startsWith("permission.")) return closed;
    if (code.startsWith("validation."))
      return { known: false, why: CHANGED, ...says };
    throw e;
  }
}

/** A number nobody has given a meaning yet: an admin saying what it is makes it a company number, typed by hand, with those plain words. Nothing is counted by this, so there is no rule to
 *  approve, and words somebody suggested stay waiting: they are put in force only by an approval, where they are read. */
function newTyped(ctx: NumbersCtx, key: string, name: string, person: string): Row {
  if (!key) return raise(ctx, "validation.precondition_failed", "Give the number a name.");
  if (!managesSpace(ctx)) return raise(ctx, "permission.no_grant", "Only an admin can add a new company number.");
  const waiting = ctx.db.all("SELECT * FROM numbers_suggestion WHERE key = ?", key) as Row[];
  if (waiting.some((s) => meaningOf(s).rule.kind !== "typed"))
    return raise(ctx, "validation.precondition_failed", "A way to count this number is waiting. Approve it or turn it down first.");
  // as with approving: what an agent proposed is not put in force by an agent
  if (ctx.principal.kind !== "person" && waiting.some((s) => !String(s["by_id"]).startsWith("usr_")))
    return raise(ctx, "permission.no_grant", "An agent suggested this, so a person types the first figure or approves it on the Dashboard.");
  ctx.db.run(
    "INSERT INTO numbers_meaning (key, version, name, sentence, rule, keeper, approved_by, approved_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?)",
    key,
    name,
    `${name}, typed in by hand`,
    JSON.stringify({ kind: "typed" }),
    person,
    person,
    ctx.now(),
  );
  ctx.emit("numbers.approved", key, { name: key, version: 1 });
  return inForce(ctx.db, key)!;
}

export async function typeIn(ctx: NumbersCtx, input: { name: string; value: number; on?: string }) {
  ensure(ctx.db);
  const person = await requireAsker(ctx, "Only a person, or their agent when they ask, can type a number in.");
  checkDays(ctx, input.on);
  const today = dayOf(ctx.now(), await companyZone(ctx));
  const day = input.on ?? today;
  if (day > today) return raise(ctx, "validation.precondition_failed", "That day has not happened yet.");
  const key = keyOf(input.name);
  const row = inForce(ctx.db, key) ?? newTyped(ctx, key, input.name.trim(), person);
  if (meaningOf(row).rule.kind !== "typed")
    return raise(ctx, "validation.precondition_failed", "This number is not one a person types in.");
  const keeper = meaningOf(row).keeper;
  if (keeper !== person && !managesSpace(ctx))
    return raise(ctx, "permission.no_grant", "Only who keeps this number, or an admin, can type it in.");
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
