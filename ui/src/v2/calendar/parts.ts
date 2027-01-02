// The Calendar page's pieces as markup. State in, words out; every value from a person goes through esc().
import { esc } from "../esc.ts";
import { ic } from "../shell/util.ts";
import { addDays, clock, dateField, dateOf, dayWords, isLong, lay, onDay, shortDay, timeField, whenWords } from "./days.ts";
import type { Cal, Event1, Opened, Written } from "./queries.ts";

/** Pixels of one hour (calendar.css draws the same). */
export const HOUR_PX = 48;
export interface Form extends Written { id: string; calendarId: string; version: number; people: string; guests: Event1["guests"]; series: boolean; /** of an event that repeats: change the whole series */ whole?: boolean; key: string }

const px = (min: number): number => Math.round((min / 60) * HOUR_PX);
/** A calendar's own colour, as its owner chose it; anything else than a plain colour is left out. */
const mark = (cals: readonly Cal[], id: string): string => {
  const c = cals.find((x) => x.id === id)?.color ?? "";
  return /^#[0-9a-f]{6}$/i.test(c) ? `--cal:${c};` : "";
};
const byTime = (a: Event1, b: Event1): number => Number(isLong(b)) - Number(isLong(a)) || a.startsAt - b.startsAt || a.endsAt - b.endsAt;

export function gridHtml(days: readonly number[], events: readonly Event1[], cals: readonly Cal[], now: number, open: string): string {
  const today = (d: number): boolean => now >= d && now < addDays(d, 1);
  const pressed = (id: string): string => (id === open ? ' aria-expanded="true"' : "");
  const heads = days.map((d) => `<button class="cl-dh${today(d) ? " now" : ""}" data-act="day" data-day="${d}" aria-label="${esc(dayWords(d, now))}"${today(d) ? ' aria-current="date"' : ""}><span>${shortDay(d)}</span><b>${dateOf(d)}</b></button>`).join("");
  const top = days.map((d) => {
    const all = events.filter((e) => isLong(e) && onDay(e, d)).sort(byTime);
    const shown = all.length > 3 ? all.slice(0, 2) : all;
    return `<div class="cl-ad">${shown.map((e) => `<button class="cl-e" style="${mark(cals, e.calendarId)}" data-act="open" data-id="${esc(e.id)}"${pressed(e.id)}><b>${esc(e.title)}</b></button>`).join("")}${all.length > shown.length ? `<button class="cl-rest" data-act="day" data-day="${d}">${all.length - shown.length} more</button>` : ""}</div>`;
  }).join("");
  const cols = days.map((d) => {
    const { blocks, rest } = lay(events, d);
    const line = today(d) ? `<i class="cl-now" style="top:${px(new Date(now).getHours() * 60 + new Date(now).getMinutes())}px"></i>` : "";
    return `<div class="cl-col${today(d) ? " now" : ""}" data-act="slot" data-day="${d}">${line}${blocks.map(({ e, top, len, lane, lanes }) =>
      `<button class="cl-e${len < 60 ? " one" : len >= 90 ? " tall" : ""}${e.endsAt < now ? " past" : ""}" style="${mark(cals, e.calendarId)}top:${px(top)}px;height:${px(len) - 2}px;left:${(lane * 100) / lanes}%;width:calc(${100 / lanes}% - 3px)" data-act="open" data-id="${esc(e.id)}"${pressed(e.id)}><b>${esc(e.title)}</b><span>${clock(Math.max(e.startsAt, d))}</span></button>`).join("")
    }${rest.map((r) => `<button class="cl-rest" style="top:${px(r.top)}px;left:${(100 * (r.lanes - 1)) / r.lanes}%;width:calc(${100 / r.lanes}% - 3px)" data-act="day" data-day="${d}">${r.n} more</button>`).join("")}</div>`;
  }).join("");
  const hours = Array.from({ length: 23 }, (_, h) => `<span style="top:${(h + 1) * HOUR_PX}px">${(h + 1) % 12 || 12} ${h < 11 ? "AM" : "PM"}</span>`).join("");
  const long = events.some((e) => isLong(e));
  return `<div class="cl-grid" data-key="grid"><div class="cl-top"><div class="cl-row"><i class="cl-gut"></i>${heads}</div>${long ? `<div class="cl-row cl-all"><i class="cl-gut">All day</i>${top}</div>` : ""}</div><div class="cl-row cl-hours"><div class="cl-gut" aria-hidden="true">${hours}</div>${cols}</div></div>`;
}

/** The days of the week on one line, the chosen one marked. */
export function stripHtml(days: readonly number[], events: readonly Event1[], day: number, now: number): string {
  return `<div class="cl-strip" data-key="strip">${days.map((d) => `<button data-act="day" data-day="${d}" aria-label="${esc(dayWords(d, now))}" aria-pressed="${d === day}"${now >= d && now < addDays(d, 1) ? ' aria-current="date"' : ""}><span>${shortDay(d).slice(0, 1)}</span><b>${dateOf(d)}</b><i${events.some((e) => onDay(e, d)) ? ' class="on"' : ""}></i></button>`).join("")}</div>`;
}

/** One day as a list. */
export function dayHtml(day: number, events: readonly Event1[], cals: readonly Cal[], now: number, open: string): string {
  const mine = events.filter((e) => onDay(e, day)).sort(byTime);
  const rows = mine.map((e) => `<li data-key="${esc(e.id)}"><button class="cl-li${e.endsAt < now ? " past" : ""}" style="${mark(cals, e.calendarId)}" data-act="open" data-id="${esc(e.id)}"${e.id === open ? ' aria-expanded="true"' : ""}><span class="cl-t">${isLong(e) ? "All day" : `${clock(Math.max(e.startsAt, day))}<br>${clock(e.endsAt)}`}</span><span class="cl-w"><b>${esc(e.title)}</b>${e.where ? `<span>${esc(e.where)}</span>` : ""}</span></button></li>`).join("");
  return `<section class="cl-day" data-key="day"><h2>${esc(dayWords(day, now))}</h2>${rows ? `<ul>${rows}</ul>` : '<p class="cl-q">Nothing on this day.</p>'}</section>`;
}

const SAID: Readonly<Record<string, string>> = { accepted: "Coming", declined: "Not coming", tentative: "Maybe" };
const ANSWERS = [["accepted", "Yes"], ["tentative", "Maybe"], ["declined", "No"]] as const;

export function eventHtml(o: Opened, cals: readonly Cal[], now: number, s: { sure: boolean; busy: boolean; said: string; all: boolean }): string {
  const e = o.event;
  const off = s.busy ? ' aria-disabled="true"' : "";
  const guests = s.all ? e.guests : e.guests.slice(0, 6);
  const cal = cals.length > 1 ? (cals.find((c) => c.id === e.calendarId)?.title ?? "") : "";
  const people = guests.length ? `<ul class="cl-g">${guests.map((g) => `<li><span>${esc(g.name || g.email)}</span><i>${SAID[g.response] ?? ""}</i></li>`).join("")}</ul>${e.guests.length > guests.length ? `<button class="cl-link" data-act="guests">Show ${e.guests.length - guests.length} more</button>` : ""}` : "";
  const answer = o.mine ? `<div class="cl-ans" role="group" aria-label="Are you coming?"><span>Are you coming?</span>${ANSWERS.map(([k, w]) => `<button class="cl-b" data-act="answer" data-k="${k}" aria-pressed="${o.mine === k}"${off}>${w}</button>`).join("")}</div>` : "";
  const foot = s.sure
    ? `<p class="cl-sure">${e.guests.length ? "Remove this event? The guests are told." : "Remove this event?"}</p><div class="cl-f"><button class="cl-b on" data-act="remove" data-focus${off}>Remove</button><button class="cl-b" data-act="keep">Keep it</button></div>`
    : `<div class="cl-f">${e.join && e.endsAt > now ? `<a class="cl-b on" href="${esc(e.join)}" target="_blank" rel="noopener noreferrer">Join the call</a>` : ""}<button class="cl-b" data-act="edit"${off}>Change</button><button class="cl-b" data-act="ask-remove"${off}>Remove</button></div>`;
  return `<h2 id="cl-pt">${esc(e.title)}</h2><p>${esc(whenWords(e, now))}</p>${e.where ? `<p>${esc(e.where)}</p>` : ""}${cal ? `<p class="cl-cal" style="${mark(cals, e.calendarId)}">${esc(cal)}</p>` : ""}${people}${e.words ? `<p class="cl-words">${esc(e.words)}</p>` : ""}${answer}${s.said ? `<p class="cl-err" role="alert">${esc(s.said)}</p>` : ""}${foot}`;
}

/** The free times that were looked for: null while nobody asked. */
export type Found = null | "wait" | { slots: { startsAt: number; endsAt: number }[]; unseen: string[] };

function foundHtml(found: Found, now: number): string {
  if (found === null) return `<button class="cl-link cl-find" type="button" data-act="find">Find a time</button>`;
  if (found === "wait") return `<p class="cl-find" role="status">Looking.</p>`;
  const list = found.slots.length ? found.slots.map((s) => `<button class="cl-b" type="button" data-act="pick" data-at="${s.startsAt}" data-to="${s.endsAt}">${esc(whenWords({ ...s, allDay: false }, now))}</button>`).join("") : "<p>No shared time in the next two weeks.</p>";
  const unseen = found.unseen.length ? `<p class="cl-q">Not checked, their calendar is not here: ${esc(found.unseen.join(", "))}</p>` : "";
  return `<div class="cl-find cl-slots" role="group" aria-label="Free times">${list}${unseen}</div>`;
}

export function formHtml(f: Form, cals: readonly Cal[], busy: boolean, said: string, found: Found = null, now = 0): string {
  // the last day of a whole-day event is the day before it ends
  const end = f.allDay ? addDays(f.endsAt, -1) : f.endsAt;
  const time = (n: string, at: number, l: string): string => (f.allDay ? "" : `<input type="time" name="${n}" value="${timeField(at)}" aria-label="${l}" required>`);
  const pick = !f.id && cals.length > 1 ? `<label><span>Calendar</span><select name="calendarId">${cals.map((c) => `<option value="${esc(c.id)}"${c.id === f.calendarId ? " selected" : ""}>${esc(c.title)}</option>`).join("")}</select></label>` : "";
  return `<form data-act="form" novalidate><h2 id="cl-pt">${f.id ? "Change event" : "New event"}</h2>
<input class="cl-name" name="title" value="${esc(f.title)}" placeholder="Name" aria-label="Name" maxlength="500" autocomplete="off" data-focus>
<div class="cl-two"><span>Starts</span><input type="date" name="d0" value="${dateField(f.startsAt)}" aria-label="Start date" required>${time("t0", f.startsAt, "Start time")}</div>
<div class="cl-two"><span>Ends</span><input type="date" name="d1" value="${dateField(end)}" aria-label="End date" required>${time("t1", f.endsAt, "End time")}</div>
<label class="cl-ck"><input type="checkbox" name="allDay"${f.allDay ? " checked" : ""}><span>All day</span></label>
<label><span>Where</span><input name="where" value="${esc(f.where)}" maxlength="500" autocomplete="off"></label>
<label><span>Guests</span><input name="people" value="${esc(f.people)}" placeholder="Email addresses" autocomplete="off" inputmode="email"></label>${f.allDay ? "" : foundHtml(found, now)}${pick}
${f.series ? '<fieldset class="cl-rep"><legend>This event repeats. Change</legend>' + [["one", "Only this one"], ["all", "The whole series"]].map(([v, w]) => `<label class="cl-ck"><input type="radio" name="which" value="${v}"${(v === "all") === !!f.whole ? " checked" : ""}><span>${w}</span></label>`).join("") + '</fieldset>' : ""}${said ? `<p class="cl-err" role="alert">${esc(said)}</p>` : ""}
<div class="cl-f"><button class="cl-b on" type="submit"${busy ? ' aria-disabled="true"' : ""}>${f.id ? "Save" : "Add"}</button><button class="cl-b" type="button" data-act="shut">Cancel</button></div></form>`;
}

export const headHtml = (title: string, back: boolean): string =>
  `<header class="cl-h">${back ? `<button class="cl-ib" data-act="week" aria-label="Back to the week" title="Back to the week">${ic("back")}</button>` : ""}<h1>${esc(title)}</h1><span class="cl-go"><button class="cl-ib" data-act="prev" aria-label="Week before" title="Week before">${ic("right", "flip")}</button><button class="cl-b" data-act="today">Today</button><button class="cl-ib" data-act="next" aria-label="Week after" title="Week after">${ic("right")}</button></span><button class="cl-b on" data-act="new">New event</button></header>`;
