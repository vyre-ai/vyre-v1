// Questions that can wait are asked together, once a week: the meanings still waiting for an admin, in one short line on Monday morning.
import { validZone } from "../../../lib/zones.ts";
import { ensure, one } from "../projections.ts";
import type { NumbersCtx, Row } from "../projections.ts";

/** The company's Monday, from 9 in its own time: the day as YYYY-MM-DD, else nothing. */
export function reviewDay(now: number, zone: string): string | undefined {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const of = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  if (of("weekday") !== "Mon" || Number(of("hour")) < 9) return undefined;
  return `${of("year")}-${of("month")}-${of("day")}`;
}

export async function weekly(ctx: NumbersCtx): Promise<string[]> {
  ensure(ctx.db);
  const names = ctx.db
    .all("SELECT name FROM numbers_suggestion GROUP BY key ORDER BY MIN(at), key")
    .map((r) => String((r as Row)["name"]));
  if (!names.length) return [];
  const got = (await ctx.call("spaces.get", {})) as { space?: { timezone?: unknown } } | undefined;
  const zone = got?.space?.timezone;
  const day = reviewDay(ctx.now(), validZone(zone) ? zone : "UTC");
  if (!day || one(ctx.db, "SELECT day FROM numbers_review WHERE day = ?", day)) return [];
  const rest = names.length - 3;
  ctx.emit("numbers.review_due", ctx.space, {
    count: names.length,
    names: `${names.slice(0, 3).join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`,
  });
  ctx.db.run("INSERT INTO numbers_review (day) VALUES (?)", day);
  return names;
}
