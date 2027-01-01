// The Chief of Staff's daily look, for the person who asks and nobody else: the switch, the latest ideas, the person's marks and what it should have told them.
// Off until the person turns it on, in each Space by itself. In a company Space it is the work one (look-work.ts). Home asks for the run when the person first opens it, so it reads only what they can read themselves.
import { sha256Hex } from "../../../kernel/src/log/hash.ts";
import { night, dayIn, type Ahead } from "../../../lib/chief-night.ts";
import { LOOK_DAYS, nameWords } from "../../../lib/chief-look.ts";
import { placeZone } from "../../../lib/routine-cron.ts";
import { smallModel } from "../../../lib/cheap-model.ts";
import type { ListedModel } from "../../../lib/cheap-model.ts";
import { workIdeas, workRun } from "./look-work.ts";
import { askerOf, call, ensure, mintId, raise, tolerant } from "../projections.ts";
import type { AgentsCtx } from "../projections.ts";

const DAY_MS = 86_400_000;
const MISSED_MOST = 500;
/** How often a failing look is tried on one day, since each try spends the person's own AI account. */
const TRIES = 2;
/** Looks in one day when new things keep arriving and nothing has been found or said, for the same reason. */
const LOOKS = 3;
type Row = { zone: string; onAt: number | null; ranDay: string | null; tryDay: string | null; tries: number; hidden: number; toldDay: string | null; seen: string | null; looks: number };

const rowOf = (ctx: AgentsCtx, personId: string): Row | undefined =>
  (ctx.db.all("SELECT zone, onAt, ranDay, tryDay, tries, hidden, toldDay, seen, looks FROM agents_look WHERE personId = ?", personId) as unknown as Row[])[0];

/** The person asking, never an agent: what the look reads and writes is theirs. */
function person(ctx: AgentsCtx): string {
  if (ctx.principal.kind !== "person") raise(ctx, "permission.no_grant", "Only you can do that.");
  ensure(ctx.db);
  return askerOf(ctx);
}

const spaceKind = async (ctx: AgentsCtx): Promise<string | undefined> =>
  (await tolerant<{ space?: { kind?: string } }>(ctx, "spaces.get", {}, {})).space?.kind;

export async function lookGet(ctx: AgentsCtx) {
  const me = person(ctx);
  const kind = await spaceKind(ctx);
  if (kind === undefined) return { available: false, on: false, ideas: [] };
  const r = rowOf(ctx, me);
  if (kind !== "personal") {
    const today = r?.onAt != null && r.ranDay ? await workIdeas(ctx, me, r.ranDay, r.zone) : [];
    return { available: true, work: true, on: r?.onAt != null, ...(r?.hidden ? { hidden: true } : {}), ideas: today };
  }
  const ideas = r?.ranDay
    ? (ctx.db.all("SELECT id, text, why, url, mark FROM agents_idea WHERE personId = ? AND day = ? ORDER BY id", me, r.ranDay) as unknown as
        { id: string; text: string; why: string; url: string | null; mark: string | null }[])
    : [];
  return {
    available: true,
    on: r?.onAt != null,
    ...(r?.hidden ? { hidden: true } : {}),
    ideas: ideas.map(i => ({ ideaId: i.id, text: i.text, why: i.why, ...(i.url ? { url: i.url } : {}), ...(i.mark ? { mark: i.mark } : {}) })),
  };
}

export async function lookSet(ctx: AgentsCtx, input: { on: boolean; zone?: string; hide?: boolean }) {
  const me = person(ctx);
  if ((await spaceKind(ctx)) === undefined) raise(ctx, "validation.precondition_failed", "This is not ready in this Space yet.");
  const old = rowOf(ctx, me);
  const zone = input.zone ?? old?.zone ?? "UTC";
  if (!placeZone(zone)) raise(ctx, "validation.bad_input", "That is not a time zone.");
  ctx.db.run(
    "INSERT INTO agents_look (personId, zone, onAt, ranDay, hidden) VALUES (?, ?, ?, NULL, ?) ON CONFLICT(personId) DO UPDATE SET zone = excluded.zone, onAt = excluded.onAt, hidden = excluded.hidden",
    me, zone, input.on ? ctx.now() : null, !input.on && input.hide ? 1 : 0,
  );
  return { on: input.on };
}

type Event = { id: string; title: string; startsAt: number; location?: string; attendees?: { email: string }[]; organizer?: string };

/** An invitation anybody can send: it counts only once the person has said yes or maybe to it. Otherwise the calendar has to say the event is their own. */
async function theirs(ctx: AgentsCtx, e: Event): Promise<boolean> {
  const got = await tolerant<{ mine?: { response: string }; own?: boolean }>(ctx, "calendar.get_event", { eventId: e.id }, {});
  if (got.mine) return got.mine.response === "accepted" || got.mine.response === "tentative";
  return got.own === true;
}

/** The person's own events and dated tasks in the next three weeks, and the addresses on those events. */
async function ahead(ctx: AgentsCtx, now: number, zone: string): Promise<{ items: Ahead[]; guests: string[] }> {
  const until = now + LOOK_DAYS * DAY_MS;
  const items: Ahead[] = [];
  const guests: string[] = [];
  const cals = await tolerant<{ calendars?: { id: string }[] }>(ctx, "calendar.list_calendars", {}, {});
  const calendarIds = (cals.calendars ?? []).map(c => c.id);
  if (calendarIds.length > 0) {
    const got = await tolerant<{ events?: Event[] }>(ctx, "calendar.list_events", { from: now, to: until, calendarIds, limit: 100 }, {});
    for (const e of got.events ?? []) {
      guests.push(...(e.attendees ?? []).map(a => a.email.split("@")[0]!), ...(e.organizer ? [e.organizer.split("@")[0]!] : []));
      if (await theirs(ctx, e)) items.push({ day: dayIn(e.startsAt, zone), title: e.title, from: "calendar", ...(e.location ? { where: e.location } : {}) });
    }
  }
  const tasks = await tolerant<{ tasks?: { title: string; due?: number }[] }>(ctx, "tasks.list", { scope: "mine", limit: 100 }, {});
  for (const t of tasks.tasks ?? []) if (t.due !== undefined && t.due >= now - DAY_MS && t.due <= until) items.push({ day: dayIn(t.due, zone), title: t.title, from: "task" });
  return { items: items.sort((a, b) => a.day.localeCompare(b.day)).slice(0, 120), guests };
}

/** Everybody Vyre knows by name here: the Space's people and the contacts. It does not guess: if either cannot be read, this fails and nothing is searched. */
async function names(ctx: AgentsCtx): Promise<string[]> {
  const out: string[] = [];
  const people = await call<{ people?: { name?: string }[] }>(ctx, "members.list", {});
  for (const p of people.people ?? []) if (p.name) out.push(p.name);
  let cursor: string | undefined;
  do {
    const page = await call<{ rows?: { fields?: { name?: unknown } }[]; next?: string }>(ctx, "records.query", { type: "contact", limit: 500, ...(cursor ? { cursor } : {}) });
    for (const r of page.rows ?? []) if (typeof r.fields?.name === "string") out.push(r.fields.name);
    cursor = page.next || undefined;
  } while (cursor && out.length < 10_000);
  return out;
}

/** One short fingerprint for each thing coming up: enough to tell a new one, without keeping its words. */
const prints = (items: readonly Ahead[]): string[] => items.map(a => sha256Hex(JSON.stringify([a.day, a.from, a.title, a.where ?? ""])).slice(0, 16));

/** Today was looked at and nothing came of it: something that has arrived since wakes one more look. Returns what is coming up, with the look already taken, or nothing. */
async function wake(ctx: AgentsCtx, me: string, r: Row, day: string): Promise<{ items: Ahead[]; guests: string[] } | undefined> {
  if (r.ranDay !== day || r.toldDay === day || r.seen === null || r.looks >= LOOKS) return undefined;
  if (ctx.db.all("SELECT 1 FROM agents_idea WHERE personId = ? AND day = ? LIMIT 1", me, day).length > 0) return undefined;
  const coming = await ahead(ctx, ctx.now(), r.zone);
  const old = new Set(JSON.parse(r.seen) as string[]);
  const now = prints(coming.items);
  if (now.every(p => old.has(p))) return undefined;
  const taken = ctx.db.run("UPDATE agents_look SET seen = ?, looks = looks + 1 WHERE personId = ? AND ranDay = ? AND seen = ? AND looks < ?", JSON.stringify(now), me, day, r.seen, LOOKS);
  return taken.changes === 0 ? undefined : coming;
}

/** agents.look.run: once a day in the person's own zone, and again when something new arrives and nothing has come of the day yet. Asked for by Home and by the five-minute pass. The day is taken before anything is read, so two devices at the same moment make one look; a look that fails gives it back, twice a day at most. The day only goes forward, so changing zones back and forth makes no new ones. */
export async function lookRun(ctx: AgentsCtx) {
  const me = person(ctx);
  const r = rowOf(ctx, me);
  const none = { ran: false, ideas: 0 };
  if (!r || r.onAt == null) return none;
  const kind = await spaceKind(ctx);
  if (kind === undefined) return none;
  const now = ctx.now();
  const day = dayIn(now, r.zone);
  const taken = ctx.db.run(
    "UPDATE agents_look SET ranDay = ?, tries = CASE WHEN tryDay IS NULL OR tryDay < ? THEN 1 ELSE tries + 1 END, tryDay = CASE WHEN tryDay IS NULL OR tryDay < ? THEN ? ELSE tryDay END WHERE personId = ? AND (ranDay IS NULL OR ranDay < ?) AND (tryDay IS NULL OR tryDay < ? OR tries < ?)",
    day, day, day, day, me, day, day, TRIES,
  );
  const woken = taken.changes === 0 && kind === "personal" ? await wake(ctx, me, r, day) : undefined;
  if (taken.changes === 0 && !woken) return none;
  /* the day's first look gives the day back; a woken one forgets it saw the new thing, and stays counted */
  const giveBack = (): void => void (woken
    ? ctx.db.run("UPDATE agents_look SET seen = ? WHERE personId = ?", r.seen, me)
    : ctx.db.run("UPDATE agents_look SET ranDay = ? WHERE personId = ?", r.ranDay, me));
  /* asked again before anything leaves and before anything is kept: the person may have turned it off, or left, while this ran */
  const stillOn = (): boolean => rowOf(ctx, me)?.onAt != null;
  try {
    if (kind !== "personal") return { ran: true, ideas: await workRun(ctx, me, day, r.zone, stillOn) };
    const mine = await tolerant<{ accounts?: { ref: string; usable: boolean; kind: string; driver?: string }[] }>(ctx, "engine.my_ai", {}, {});
    const usable = (mine.accounts ?? []).filter(a => a.usable);
    const account = usable.find(a => a.kind === "subscription") ?? usable[0];
    if (!account) {
      /* nothing was spent, so this was no try */
      if (woken) giveBack();
      else ctx.db.run("UPDATE agents_look SET ranDay = ?, tryDay = ?, tries = ? WHERE personId = ?", r.ranDay, r.tryDay, r.tries, me);
      return none;
    }
    /* the looking and the picking use the small model of the person's own account; none known, the account default */
    const listed = await tolerant<{ models?: ListedModel[] }>(ctx, "engine.models.list", { accountRef: account.ref, probe: false }, {});
    const model = account.driver ? await smallModel((cap, i) => tolerant(ctx, cap, i, {}), account.driver, listed.models ?? []) : null;
    const coming = woken ?? (await ahead(ctx, now, r.zone));
    if (!woken) ctx.db.run("UPDATE agents_look SET seen = ?, looks = 1 WHERE personId = ?", JSON.stringify(prints(coming.items)), me);
    const ideas = await night(
      { now, zone: r.zone, ahead: coming.items, names: nameWords([...(await names(ctx)), ...coming.guests]) },
      {
        complete: async (system, prompt) => (stillOn() ? ((await call<{ text?: string }>(ctx, "engine.complete", { accountRef: account.ref, ...(model ? { model } : {}), system, prompt })).text ?? "") : ""),
        search: async query => (stillOn() ? ((await tolerant<{ results?: { title: string; url: string; snippet: string }[] }>(ctx, "computers.chrome.search", { query }, {})).results ?? []) : []),
      },
    );
    if (!stillOn()) return none;
    for (const i of ideas)
      ctx.db.run("INSERT INTO agents_idea (id, personId, day, text, why, url, mark, createdAt) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)", mintId("ida"), me, day, i.text, i.why, i.url ?? null, now);
    return { ran: true, ideas: ideas.length };
  } catch (e) {
    giveBack();
    throw e;
  }
}

/** The part of the day, in the person's own zone, in which the Chief of Staff may speak up: from 08:00, and not after 20:00. */
const SPEAK_FROM = 8;
const SPEAK_TO = 20;
const hourIn = (at: number, zone: string): number => Number(new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", hourCycle: "h23" }).format(at));

/** Whose look may run and speak now: it is on, it is their daytime, and nothing was said today. */
export function lookDue(ctx: AgentsCtx): { people: string[] } {
  ensure(ctx.db);
  const now = ctx.now();
  const rows = ctx.db.all("SELECT personId, zone, toldDay FROM agents_look WHERE onAt IS NOT NULL") as unknown as { personId: string; zone: string; toldDay: string | null }[];
  return { people: rows.filter(r => r.toldDay !== dayIn(now, r.zone) && hourIn(now, r.zone) >= SPEAK_FROM && hourIn(now, r.zone) < SPEAK_TO).map(r => r.personId) };
}

/** Takes today's one message for this person and says which agent writes it: their Chief of Staff. Nothing when today is taken, the look is off or they have no Chief of Staff. */
export function lookClaim(ctx: AgentsCtx, input: { personId: string }): { agentId?: string; agentName?: string } {
  ensure(ctx.db);
  const chief = (ctx.db.all("SELECT id, name FROM agents_agent WHERE ownerId = ? AND chiefAt IS NOT NULL AND deletedAt IS NULL AND paused = 0 ORDER BY chiefAt DESC LIMIT 1", input.personId) as unknown as { id: string; name: string }[])[0];
  const r = rowOf(ctx, input.personId);
  if (!chief || !r || r.onAt == null) return {};
  const day = dayIn(ctx.now(), r.zone);
  /* only what was found today: a run that could not happen leaves yesterday's ideas standing, and they are not said again as today's */
  if (r.ranDay !== day) return {};
  const taken = ctx.db.run("UPDATE agents_look SET toldDay = ? WHERE personId = ? AND (toldDay IS NULL OR toldDay <> ?)", day, input.personId, day);
  return taken.changes === 0 ? {} : { agentId: chief.id, agentName: chief.name };
}

/** The message was not written: today is free again. */
export function lookUnclaim(ctx: AgentsCtx, input: { personId: string }): Record<string, never> {
  ensure(ctx.db);
  ctx.db.run("UPDATE agents_look SET toldDay = NULL WHERE personId = ?", input.personId);
  return {};
}

/** A person who leaves takes all of it with them: the switch, the ideas and what they wrote. */
export function forgetLook(ctx: AgentsCtx, personId: string): void {
  for (const table of ["agents_look", "agents_idea", "agents_missed"]) ctx.db.run(`DELETE FROM ${table} WHERE personId = ?`, personId);
}

export async function lookMark(ctx: AgentsCtx, input: { ideaId: string; mark: string }) {
  const me = person(ctx);
  const found = ctx.db.all("SELECT 1 AS x FROM agents_idea WHERE id = ? AND personId = ?", input.ideaId, me);
  if (found.length === 0) raise(ctx, "validation.not_found", "That idea is gone.");
  ctx.db.run("UPDATE agents_idea SET mark = ? WHERE id = ? AND personId = ?", input.mark, input.ideaId, me);
  return { marked: true };
}

/** What it should have told the person: kept in their words, to be counted against what it did bring. */
export async function lookMissed(ctx: AgentsCtx, input: { text: string }) {
  const me = person(ctx);
  const text = input.text.trim();
  if (!text) raise(ctx, "validation.bad_input", "Write what it was.");
  ctx.db.run("INSERT INTO agents_missed (id, personId, text, createdAt) VALUES (?, ?, ?, ?)", mintId("mis"), me, text.slice(0, MISSED_MOST), ctx.now());
  return { saved: true };
}
