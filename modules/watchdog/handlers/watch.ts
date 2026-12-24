// The clock's half: read each rule as the person who wrote it, and tell them once when it is broken. It only reads and tells; it cannot change anything else.
// When to look and "once" are the shared piece's (lib/when.ts). What a rule reads and says is here.
import { whenHooks } from "../../../lib/when.ts";
import type { Answer, Quiet } from "../../../lib/when.ts";
import { instantOfWall, partsIn, validZone } from "../../../lib/zones.ts";
import { readerFor } from "../host.ts";
import type { Read } from "../host.ts";
import { projectOf } from "../projections.ts";
import type { RuleRow, State, WatchdogCtx } from "../projections.ts";
import { dollars } from "../words.ts";
import type { Check, Period } from "../words.ts";

/** When the running day, week (from Monday) or month began on the Space's clock. */
export function periodStart(now: number, period: Period, zone: string): number {
  const p = partsIn(now, zone);
  const midnight = Date.UTC(p.year, p.month - 1, p.day);
  const back = period === "week" ? (new Date(midnight).getUTCDay() + 6) % 7 : 0;
  return instantOfWall(period === "month" ? Date.UTC(p.year, p.month - 1, 1) : midnight - back * 86_400_000, zone);
}

interface Spent {
  micros: number;
  /** false when some spending is not in the number: a tool that gave no price, or a project the writer cannot open */
  all: boolean;
}
async function spent(read: Read, r: RuleRow, from: number, to: number): Promise<Spent> {
  if (r.scope === "space") {
    const out = (await read("engine.spend.by_space", { from, to })) as { totalMicros: number; unknownCount: unknown[]; whole: boolean };
    return { micros: out.totalMicros, all: out.whole && out.unknownCount.length === 0 };
  }
  // no longer in the chat: this read refuses. A chat that moved has spent under more than one project, and no read gives the whole of it
  if (r.scope === "thread" && (await projectOf(read, r.scope_id)) !== r.project_id) throw new Error("this chat's spending is not counted under the rule's project");
  const out = (await read("engine.spend.by_project", { projectId: r.project_id, from, to })) as {
    totalMicros: number;
    otherMicros: number;
    byThread: { threadId: string; micros: number }[];
    unknownCount: unknown[];
  };
  const all = out.unknownCount.length === 0;
  if (r.scope === "project") return { micros: out.totalMicros, all };
  const mine = out.byThread.find((t) => t.threadId === r.scope_id);
  // a chat without a name is counted with the others there, so its own number is not known
  return { micros: mine?.micros ?? 0, all: all && (mine !== undefined || out.otherMicros === 0) };
}

export interface Reading {
  state: Exclude<State, "new">;
  /** What the person is told about once: this period, or this time it went wrong. */
  key: string;
  says: string;
  /** Where the period it is about began: reading again starts here while its writer has not been told. */
  from: number;
  /** Up to when this reading is the last word. */
  to: number;
}
const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
/** When it was, in words. A period that is over is named by its first day. */
function whenWords(period: Period, from: number, zone: string, over: boolean): string {
  if (!over) return `this ${period}`;
  const p = partsIn(from, zone);
  const day = DATE.format(Date.UTC(p.year, p.month - 1, p.day));
  return period === "day" ? `on ${day}` : `in the ${period} from ${day}`;
}
/** One rule, read now: first each period that ended since it was last read, then the running one. Whatever sets the moment (the clock today) calls only this. */
export async function* readRule(read: Read, r: RuleRow, now: number): AsyncGenerator<Reading> {
  const c = JSON.parse(r.check_json) as Check;
  const over = (n: number, limit: number): boolean => (c.orMore ? n >= limit : n > limit);
  if (c.what === "tasks") {
    const { project } = (await read("projects.get", { projectId: r.project_id })) as { project: { openTasks: number; lateTasks: number } };
    const n = c.which === "open" ? project.openTasks : project.lateTasks;
    return yield { state: over(n, c.count) ? "broken" : "ok", key: "since", says: `${n} ${n === 1 ? "task is" : "tasks are"} ${c.which}`, from: now, to: now };
  }
  const set = ((await read("spaces.get", {})) as { space?: { timezone?: unknown } }).space?.timezone;
  const zone = validZone(set) ? set : "UTC";
  const running = periodStart(now, c.period, zone);
  for (let from = periodStart(Math.min(r.read_to, now), c.period, zone); from <= running; ) {
    // 40 days on is always in the next month, 8 in the next week, 36 hours in the next day (also when the clocks change)
    const next = periodStart(from + { day: 1.5, week: 8, month: 40 }[c.period] * 86_400_000, c.period, zone);
    const to = from === running ? now : next - 1;
    const n = await spent(read, r, from, to);
    yield {
      state: over(n.micros, c.micros) ? "broken" : n.all ? "ok" : "unreadable",
      key: `${c.period}:${from}`,
      says: `${dollars(n.micros)} spent ${whenWords(c.period, from, zone, from !== running)}`,
      from,
      to: from === running ? now : next,
    };
    from = next;
  }
}

async function tell(ctx: Quiet<WatchdogCtx>, r: RuleRow, got: { key: string; says: string }): Promise<void> {
  await ctx.call("notifications.send", {
    to: r.author,
    kind: "rule.broken",
    ...(r.scope === "space" ? {} : { subject: { type: r.scope, id: r.scope_id } }),
    data: { title: got.says },
    body: `Your rule: ${r.text}`,
    // the same notice sent again (a stop between sending and writing it down) is the same notice
    collapseKey: `rule.broken:${r.id}:${got.key}`,
  });
}

function keep(ctx: Quiet<WatchdogCtx>, r: RuleRow, state: State, readTo: number): void {
  if (state !== r.state || readTo !== r.read_to) ctx.db.run("UPDATE watchdog_rule SET state = ?, read_to = ? WHERE id = ?", state, readTo, r.id);
}

/** Every period since the last look, as answers. What cannot be read or counted is never a "no", so nothing is ever called fine that is not. */
async function ask(ctx: Quiet<WatchdogCtx>, r: RuleRow): Promise<Answer[]> {
  const got: Reading[] = [];
  try {
    const read = readerFor(ctx, r.author);
    if (!read) throw new Error("the host gave no way to read");
    for await (const reading of readRule(read, r, ctx.now())) got.push(reading);
  } catch (e) {
    keep(ctx, r, "unreadable", r.read_to);
    throw e;
  }
  const last = got.at(-1)!;
  // the next look starts at the first period its writer has still to hear of, so a notice that does not go out is not lost
  const due = got.slice(got.findIndex((g) => g.key === r.told_key) + 1).find((g) => g.state === "broken");
  keep(ctx, r, last.state, due ? due.from : last.to);
  return got.map((g) => (g.state === "broken" ? { state: "yes", key: g.key, says: g.says } : { state: g.state === "ok" ? "no" : "unseen" }));
}

const ruleById = (ctx: Quiet<WatchdogCtx>, id: string): RuleRow | undefined =>
  ctx.db.all("SELECT * FROM watchdog_rule WHERE id = ?", id)[0] as RuleRow | undefined;

/** Every two minutes: a rule is told soon enough to act on, and reading costs no model call. */
export const watching = whenHooks<WatchdogCtx, RuleRow>("watchdog.watch", {
  on: [],
  everyMs: 120_000,
  open: (ctx) => ctx.db.all("SELECT * FROM watchdog_rule ORDER BY created_at, id") as RuleRow[],
  id: (r) => r.id,
  get: ruleById,
  read: ask,
  fired: (r) => r.told_key,
  fire: (ctx, r, yes) => tell(ctx, r, yes),
  mark: (ctx, r, key) => void ctx.db.run("UPDATE watchdog_rule SET told_key = ? WHERE id = ?", key, r.id),
});
