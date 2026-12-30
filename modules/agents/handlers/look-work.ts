// The daily look at work (ticket 688): what waits for this person in a company Space, found by fixed rules. Their own tasks and their own meetings, no AI, no web search, no account.
// A kept line is only a pointer (`about`): the words are made again from what the person can open now, so a line that is done, moved, cancelled or shut goes.
import { dayIn } from "../../../lib/zones.ts";
import { call, mintId, tolerant } from "../projections.ts";
import type { AgentsCtx } from "../projections.ts";

const DAY_MS = 86_400_000;
const MOST = 3;
/** A task and a meeting are coming up when they are today or tomorrow. */
const DUE_DAYS = 1;
/** Older than this, a date that passed is no longer news. */
const LATE_DAYS = 7;
const STUCK_DAYS = 3;

type Task = { id: string; title: string; state: string; assigned?: { kind: string; id: string }; takenBy?: string; due?: number; updatedAt?: number; createdBy?: string; archived?: unknown; snoozedUntil?: number };
/** The person who asked, by the name the Space shows: a task somebody gave you is a promise to them. */
type Names = ReadonlyMap<string, string>;
type Event = { id: string; title: string; calendarId: string; startsAt: number; status?: string; allDay?: boolean; attendees?: unknown[] };
type Got = { event?: Event; mine?: { response: string }; own?: boolean; repeats?: unknown };
/** `rank` puts the lines in order: late, meetings, coming up, stuck. */
export type Line = { about: string; rank: number; at: number; text: string; why: string };

const words = (at: number, zone: string, more: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat("en-GB", { timeZone: zone, ...more }).format(at);
const whole = (title: string): string => title.trim().replace(/[.!?]+$/, "");
const daysFrom = (now: number, at: number, zone: string): number => dayIn(at, zone) - dayIn(now, zone);
const soon = (now: number, at: number, zone: string): string => {
  const n = daysFrom(now, at, zone);
  return n === 0 ? "today" : n === 1 ? "tomorrow" : words(at, zone, { weekday: "long" });
};

/** Work the person does: given to them by name and not taken by somebody else, or taken by them. Checking or approving another's work is not it. */
function taskLine(t: Task, me: string, now: number, zone: string, names: Names): Line | null {
  const mine = t.takenBy ? t.takenBy === me : t.assigned?.kind === "person" && t.assigned.id === me;
  if (!mine || (t.state !== "todo" && t.state !== "doing")) return null;
  // put away or put off: tasks.get still opens it, so it is asked here
  if (t.archived !== undefined || (t.snoozedUntil ?? 0) > now) return null;
  const about = `task:${t.id}:${t.due ?? 0}`;
  const why = "From your tasks.";
  const asker = t.createdBy && t.createdBy !== me ? names.get(t.createdBy) : undefined;
  const to = asker ? `, for ${asker}` : "";
  if (t.due !== undefined) {
    const n = daysFrom(now, t.due, zone);
    if (n < 0 && n >= -LATE_DAYS) return { about, rank: 0, at: t.due, text: `Late${to}: ${whole(t.title)}.`, why: `${why} It was due ${words(t.due, zone, { day: "numeric", month: "long" })}.` };
    if (n >= 0 && n <= DUE_DAYS) return { about, rank: 2, at: t.due, text: `Due ${soon(now, t.due, zone)}${to}: ${whole(t.title)}.`, why };
  }
  const still = t.updatedAt === undefined ? 0 : Math.floor((now - t.updatedAt) / DAY_MS);
  return t.state === "doing" && still >= STUCK_DAYS ? { about, rank: 3, at: t.updatedAt!, text: `Not moved for ${still} days${to}: ${whole(t.title)}.`, why: `${why} You started it.` } : null;
}

/** A meeting with other people that the person said yes or maybe to, or made. A repeating one is no news. */
function eventLine(got: Got, calendars: ReadonlySet<string>, now: number, zone: string): Line | null {
  const e = got.event;
  if (!e || e.status === "canceled" || e.allDay || got.repeats || !calendars.has(e.calendarId)) return null;
  const going = got.mine ? got.mine.response === "accepted" || got.mine.response === "tentative" : got.own === true;
  const others = (e.attendees?.length ?? 0) - (got.mine ? 1 : 0);
  if (!going || others < 1 || e.startsAt < now || daysFrom(now, e.startsAt, zone) > 1) return null;
  const when = soon(now, e.startsAt, zone);
  return {
    about: `event:${e.id}:${e.startsAt}`,
    rank: 1,
    at: e.startsAt,
    text: `${when[0]!.toUpperCase()}${when.slice(1)} at ${words(e.startsAt, zone, { hour: "2-digit", minute: "2-digit" })}: ${whole(e.title)}.`,
    why: "From your calendar.",
  };
}

/** The person's company calendars: one they marked Personal is never read for the work card. */
async function calendarsOf(ctx: AgentsCtx, read: typeof call): Promise<Set<string>> {
  const got = await read<{ calendars?: { id: string; personal?: boolean }[] }>(ctx, "calendar.list_calendars", {});
  return new Set((got.calendars ?? []).filter((c) => c.personal === false).map((c) => c.id));
}

/** A name that cannot be read is left out of the line: the task is still the person's own. */
async function namesOf(ctx: AgentsCtx): Promise<Names> {
  const got = await tolerant<{ people?: { id: string; name?: string }[] }>(ctx, "members.list", { limit: 200 }, {});
  return new Map((got.people ?? []).flatMap((p) => (p.name ? [[p.id, p.name] as const] : [])));
}

/** A read that fails throws, so it is not taken for a quiet day. */
async function found(ctx: AgentsCtx, me: string, now: number, zone: string): Promise<Line[]> {
  const out: Line[] = [];
  const tasks = await call<{ tasks?: Task[] }>(ctx, "tasks.list", { scope: "mine", states: ["todo", "doing"], limit: 500 });
  const names = await namesOf(ctx);
  for (const t of tasks.tasks ?? []) {
    const line = taskLine(t, me, now, zone, names);
    if (line) out.push(line);
  }
  const calendars = await calendarsOf(ctx, call);
  if (calendars.size > 0) {
    // every page: a shared calendar full of other people's meetings must not push the person's own off the end
    let cursor: string | undefined;
    do {
      const page = await call<{ events?: Event[]; next?: string }>(ctx, "calendar.list_events", { from: now, to: now + 2 * DAY_MS, calendarIds: [...calendars], limit: 500, ...(cursor ? { cursor } : {}) });
      for (const e of page.events ?? []) {
        const line = eventLine(await call<Got>(ctx, "calendar.get_event", { eventId: e.id }), calendars, now, zone);
        if (line) out.push(line);
      }
      cursor = page.next;
    } while (cursor);
  }
  return out.sort((a, b) => a.rank - b.rank || a.at - b.at || a.about.localeCompare(b.about));
}

/** Today's look: at most three, none that was brought before. */
export async function workRun(ctx: AgentsCtx, me: string, day: string, zone: string, stillOn: () => boolean): Promise<number> {
  const now = ctx.now();
  const lines = await found(ctx, me, now, zone);
  if (!stillOn()) return 0;
  const before = new Set((ctx.db.all("SELECT about FROM agents_idea WHERE personId = ? AND about IS NOT NULL", me) as unknown as { about: string }[]).map((r) => r.about));
  const fresh = lines.filter((l) => !before.has(l.about)).slice(0, MOST);
  fresh.forEach((l, i) =>
    ctx.db.run("INSERT INTO agents_idea (id, personId, day, text, why, url, mark, createdAt, about) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)", mintId("ida"), me, day, "", l.why, now + i, l.about),
  );
  return fresh.length;
}

export type Shown = { ideaId: string; text: string; why: string; mark?: string };

/** The day's lines as they stand now, read with the person's own rights. */
export async function workIdeas(ctx: AgentsCtx, me: string, day: string, zone: string): Promise<Shown[]> {
  const kept = ctx.db.all("SELECT id, about, mark FROM agents_idea WHERE personId = ? AND day = ? AND about IS NOT NULL ORDER BY createdAt", me, day) as unknown as { id: string; about: string; mark: string | null }[];
  if (kept.length === 0) return [];
  const now = ctx.now();
  const calendars = await calendarsOf(ctx, <T>(c: AgentsCtx, cap: string, input: unknown) => tolerant<T>(c, cap, input, {} as T));
  const names = await namesOf(ctx);
  const out: Shown[] = [];
  for (const k of kept) {
    const [kind, id] = k.about.split(":");
    let line: Line | null = null;
    if (kind === "event") line = eventLine(await tolerant<Got>(ctx, "calendar.get_event", { eventId: id }, {}), calendars, now, zone);
    else {
      const got = await tolerant<{ task?: Task }>(ctx, "tasks.get", { taskId: id }, {});
      if (got.task) line = taskLine(got.task, me, now, zone, names);
    }
    if (line?.about === k.about) out.push({ ideaId: k.id, text: line.text, why: line.why, ...(k.mark ? { mark: k.mark } : {}) });
  }
  return out;
}
