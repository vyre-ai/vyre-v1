// What the Calendar page reads and does (surface contract, BUILD-2.0-SURFACE-LANES.md). Every time is an instant in ms; an all-day event starts and ends at midnight where the person is.
export interface Guest { email: string; name: string; response: string }
export interface Event1 {
  id: string;
  calendarId: string;
  title: string;
  startsAt: number;
  endsAt: number;
  allDay: boolean;
  where: string;
  /** A video call's address, https only. */
  join: string;
  words: string;
  guests: Guest[];
  series: boolean;
  version: number;
}
export interface Cal { id: string; title: string; color: string }
export interface Week { events: Event1[]; /** more than one answer holds */ more: boolean }
/** One event opened: `mine` is the person's own answer when they are invited by somebody else. */
export interface Opened { event: Event1; mine: string }

export interface Written { title: string; startsAt: number; endsAt: number; allDay: boolean; where: string; emails: string[] }

export type Queries = {
  "calendar.events": { in: { from: number; to: number }; out: Week };
  "calendar.list": { in: Record<string, never>; out: Cal[] };
  "calendar.event": { in: { id: string }; out: Opened };
};

export type Actions = {
  /** `calendarId` empty: the person has no calendar yet, so one of their own is made first. */
  "calendar.add": { in: Written & { calendarId: string; key: string }; out: { id: string } };
  /** Of an event that repeats, only this one unless `whole`. `guests` as they are now, so a kept guest keeps the name and the answer. */
  "calendar.change": { in: Written & { id: string; version: number; guests: Guest[]; whole?: boolean }; out: { id: string } };
  "calendar.remove": { in: { id: string }; out: unknown };
  "calendar.answer": { in: { id: string; response: "accepted" | "tentative" | "declined" }; out: unknown };
};
