// The Calendar page on the real product: the calendar module answers everything.
import type { LiveMaps } from "../provider/types.ts";
import { fromUtcDay, toUtcDay } from "./days.ts";
import type { Cal, Event1, Guest, Opened, Week, Written } from "./queries.ts";

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" ? (v as Rec) : {});
const list = (v: unknown): Rec[] => (Array.isArray(v) ? v.map(rec) : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" ? v : 0);

const HOUR = 3_600_000;
/** The most one answer holds (calendar.list_events). */
const LIMIT = 500;

/** Google and Outlook write descriptions as a page: the words without the tags. The page still escapes them. */
export const plainWords = (s: string): string =>
  s.replace(/<(br|\/p|\/div|\/li)\b[^>]*>/gi, "\n").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\n{3,}/g, "\n\n").trim();

const guestOf = (g: Rec): Guest => ({ email: str(g["email"]), name: str(g["name"]), response: str(g["response"]) });
export const eventOf = (raw: unknown): Event1 => {
  const e = rec(raw);
  const allDay = e["allDay"] === true;
  // the calendar keeps a whole day as midnight to midnight in UTC, whatever zone it is read in
  const at = (v: unknown): number => (allDay ? fromUtcDay(num(v)) : num(v));
  const join = str(e["joinUrl"]);
  return {
    id: str(e["id"]),
    calendarId: str(e["calendarId"]),
    title: str(e["title"]).trim() || "No title",
    startsAt: at(e["startsAt"]),
    endsAt: at(e["endsAt"]),
    allDay,
    where: str(e["location"]),
    join: /^https:\/\//i.test(join) ? join : "",
    words: plainWords(str(e["description"])),
    guests: list(e["attendees"]).map(guestOf),
    series: str(e["seriesId"]) !== "",
    version: num(e["version"]),
  };
};
export const weekOf = (raw: unknown, input: unknown): Week => {
  const { from, to } = rec(input);
  const events = list(rec(raw)["events"]).filter((e) => str(e["status"]) !== "canceled").map(eventOf);
  return { events: events.filter((e) => e.startsAt < num(to) && e.endsAt > num(from)), more: str(rec(raw)["next"]) !== "" };
};
const openedOf = (raw: unknown): Opened => {
  const mine = rec(rec(raw)["mine"]);
  const event = rec(rec(raw)["event"]);
  return { event: eventOf(event), mine: str(mine["email"]) && str(mine["email"]) !== str(event["organizer"]) ? str(mine["response"]) || "needs_action" : "" };
};

const written = (w: Written): Rec => ({
  title: w.title,
  startsAt: w.allDay ? toUtcDay(w.startsAt) : w.startsAt,
  endsAt: w.allDay ? toUtcDay(w.endsAt) : w.endsAt,
  allDay: w.allDay,
  location: w.where,
});
const idOf = (a: unknown): { id: string } => ({ id: str(rec(rec(a)["event"])["id"]) });

export const maps: LiveMaps = {
  get: {
    // half a day wider on both sides: a whole day is kept in UTC, and weekOf leaves out what is not in the week here
    "calendar.events": { cap: "calendar.list_events", input: (i) => ({ from: num(rec(i)["from"]) - 14 * HOUR, to: num(rec(i)["to"]) + 14 * HOUR, limit: LIMIT }), out: weekOf },
    "calendar.list": { cap: "calendar.list_calendars", out: (a): Cal[] => list(rec(a)["calendars"]).map((c) => ({ id: str(c["id"]), title: str(c["title"]), color: str(c["color"]) })) },
    "calendar.event": { cap: "calendar.get_event", input: (i) => ({ eventId: str(rec(i)["id"]) }), out: openedOf },
  },
  act: {
    "calendar.add": {
      cap: "calendar.create_event",
      input: async (i, call) => {
        const w = i as Written & { calendarId: string; key: string };
        const calendarId = w.calendarId || str(rec(rec(await call!("calendar.create_calendar", { title: "Calendar", personal: true, idempotencyKey: `${w.key}:calendar` }))["calendar"])["id"]);
        return { ...written(w), calendarId, attendees: w.emails.map((email) => ({ email })), idempotencyKey: w.key };
      },
      out: idOf,
    },
    "calendar.change": {
      cap: "calendar.update_event",
      input: (i) => {
        const w = i as Written & { id: string; version: number; guests: Guest[]; whole?: boolean };
        const kept = new Map(w.guests.map((g) => [g.email.toLowerCase(), g]));
        const same = w.emails.length === w.guests.length && w.emails.every((e) => kept.has(e.toLowerCase()));
        const attendees = w.emails.map((email) => {
          const g = kept.get(email.toLowerCase());
          return { email, ...(g?.name ? { name: g.name } : {}), ...(g?.response ? { response: g.response } : {}) };
        });
        return { eventId: w.id, ...written(w), ...(same ? {} : { attendees }), scope: w.whole ? "all" : "this", ...(w.version ? { expectedVersion: w.version } : {}) };
      },
      out: idOf,
    },
    "calendar.remove": { cap: "calendar.delete_event", input: (i) => ({ eventId: str(rec(i)["id"]) }) },
    "calendar.answer": { cap: "calendar.respond", input: (i) => ({ eventId: str(rec(i)["id"]), response: str(rec(i)["response"]) }) },
  },
};
