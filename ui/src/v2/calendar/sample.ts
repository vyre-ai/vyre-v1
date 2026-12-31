// Sample answers for the harness: the shape live.ts gives, with made-up events. The product never draws from this.
import type { SampleSet } from "../provider/types.ts";
import { addDays, dayStart, weekDays } from "./days.ts";
import type { Event1, Opened, Written } from "./queries.ts";

// Thursday 17 December 2026, where the harness's clock stands
const WEEK = weekDays(new Date(2026, 11, 17, 9).getTime());
let n = 0;
const ev = (day: number, h: number, len: number, title: string, over: Partial<Event1> = {}): Event1 => {
  const startsAt = new Date(addDays(WEEK[0]!, day)).setHours(0, h * 60, 0, 0);
  return { id: `cev_${++n}`, calendarId: "cal_a", title, startsAt, endsAt: startsAt + len * 60_000, allDay: false, where: "", join: "", words: "", guests: [], series: false, version: 1, ...over };
};
const day = (from: number, len: number, title: string): Event1 => ev(from, 0, 0, title, { allDay: true, startsAt: addDays(WEEK[0]!, from), endsAt: addDays(WEEK[0]!, from + len), calendarId: "cal_b" });

let events: Event1[] = [
  ev(0, 9, 30, "Plan the week", { series: true }),
  ev(1, 10, 60, "Coastline Dental, first call", { join: "https://meet.example.com/abc", guests: [{ email: "ana@coastline.example", name: "Ana Reyes", response: "accepted" }, { email: "you@northwind.example", name: "", response: "accepted" }] }),
  ev(3, 10, 60, "Look at the venue", { where: "Harbour Hall, 12 Quay Street", words: "Ask about chairs and the deposit." }),
  ev(3, 10.5, 60, "Call with the printer", { calendarId: "cal_b" }),
  ev(3, 14, 45, "Interview with Sam Okafor", { join: "https://meet.example.com/def", guests: [{ email: "sam@example.com", name: "Sam Okafor", response: "needs_action" }] }),
  ev(4, 11, 60, "Budget"), ev(4, 11, 60, "Second interview"), ev(4, 11.25, 30, "Bank"), ev(4, 11.5, 60, "Lunch with Priya"),
  day(2, 3, "Trade fair"),
];
const written = (i: unknown): Partial<Event1> => {
  const w = i as Written;
  return { title: w.title, startsAt: w.startsAt, endsAt: w.endsAt, allDay: w.allDay, where: w.where, guests: w.emails.map((email) => ({ email, name: "", response: "" })) };
};
const idIn = (i: unknown): string => (i as { id: string }).id;
export const sample: SampleSet = {
  "calendar.events": (i) => {
    const { from, to } = i as { from: number; to: number };
    return { events: events.filter((e) => e.startsAt < to && e.endsAt > from), more: false };
  },
  "calendar.list": [{ id: "cal_a", title: "Work", color: "#2f7d5b" }, { id: "cal_b", title: "Home", color: "#b45f2a" }],
  "calendar.event": (i): Opened | null => {
    const e = events.find((x) => x.id === idIn(i));
    return e ? { event: e, mine: e.title.startsWith("Coastline") ? "accepted" : "" } : null;
  },
  "calendar.add": (i) => {
    const e = { ...ev(0, 0, 0, ""), ...written(i), calendarId: (i as { calendarId: string }).calendarId };
    events = [...events, e];
    return { id: e.id };
  },
  "calendar.change": (i) => {
    events = events.map((e) => (e.id === idIn(i) ? { ...e, ...written(i) } : e));
    return { id: idIn(i) };
  },
  "calendar.remove": (i) => {
    events = events.filter((e) => e.id !== idIn(i));
    return { deleted: true };
  },
  "calendar.answer": () => ({}),
  "session.me": { id: "usr_me" },
  "calendar.find_time": (i) => {
    const { from, durationMinutes } = i as { from: number; durationMinutes: number };
    const at = (d: number, h: number) => new Date(addDays(dayStart(from), d)).setHours(h, 0, 0, 0);
    return { slots: [at(1, 10), at(1, 14), at(4, 9)].map((s) => ({ startsAt: s, endsAt: s + durationMinutes * 60_000 })) };
  },
  "calendar.availability": (i) => ({ busy: [], unknown: (i as { people: string[] }).people.filter((p) => p.endsWith("@elsewhere.example")) }),
};
