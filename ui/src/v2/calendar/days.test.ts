// The days of the calendar, and what goes to and comes from the calendar module.
import assert from "node:assert/strict";
import test from "node:test";
import { addDays, fieldsAt, LANES, lay, monthOf, toUtcDay, weekDays, whenWords } from "./days.ts";
import { eventOf, maps, plainWords, weekOf } from "./live.ts";
import { eventHtml, gridHtml } from "./parts.ts";
import type { Event1 } from "./queries.ts";

const at = (d: number, h = 0, m = 0): number => new Date(2026, 11, d, h, m).getTime();
const ev = (id: string, from: number, to: number, over: Partial<Event1> = {}): Event1 => ({ id, calendarId: "c", title: id, startsAt: from, endsAt: to, allDay: false, where: "", join: "", words: "", guests: [], series: false, version: 3, ...over });
const input = async (act: string, i: unknown, call?: unknown): Promise<Record<string, unknown>> => {
  const m = (maps.act as unknown as Record<string, { input(i: unknown, call?: unknown): unknown }>)[act]!;
  return (await m.input(i, call)) as Record<string, unknown>;
};

test("a week begins on Monday, also when the day is a Sunday, and says both months it is in", () => {
  assert.equal(weekDays(at(20, 23))[0], at(14));
  assert.equal(weekDays(at(14))[6], at(20));
  assert.equal(monthOf(weekDays(at(17))), "December 2026");
  assert.equal(monthOf(weekDays(at(31))), "December 2026 to January 2027");
  assert.equal(monthOf(weekDays(at(31)), true), "Dec 2026 to Jan 2027", "a phone has one line for it");
});

test("events at the same time stand side by side; too many are counted and none is lost", () => {
  const two = lay([ev("a", at(17, 10), at(17, 11)), ev("b", at(17, 10, 30), at(17, 11, 30)), ev("c", at(17, 14), at(17, 15))], at(17));
  assert.deepEqual(two.blocks.map((b) => [b.e.id, b.lane, b.lanes]), [["a", 0, 2], ["b", 1, 2], ["c", 0, 1]]);
  const many = Array.from({ length: 300 }, (_, n) => ev(`e${n}`, at(17, 9), at(17, 10)));
  const { blocks, rest } = lay(many, at(17));
  assert.equal(blocks.length, LANES - 1);
  assert.equal(blocks.length + rest.reduce((n, r) => n + r.n, 0), 300);
});

test("an event over midnight is on both days, and its words name both", () => {
  const e = ev("night", at(17, 23), at(18, 1));
  assert.deepEqual([lay([e], at(17)).blocks[0]!.top, lay([e], at(18)).blocks[0]!.top], [1380, 0]);
  assert.match(whenWords(e, at(17, 9)), /^Today .+ to Tomorrow /);
});

test("a whole day is kept in UTC and stays on its own day here", () => {
  const e = eventOf({ id: "x", allDay: true, startsAt: Date.UTC(2026, 11, 17), endsAt: Date.UTC(2026, 11, 18) });
  assert.deepEqual([e.startsAt, e.endsAt], [at(17), at(18)]);
  assert.equal(toUtcDay(e.startsAt), Date.UTC(2026, 11, 17));
  assert.ok(Number.isNaN(fieldsAt("", "09:00")) && Number.isNaN(fieldsAt("2026-12-17", "")), "an empty field is no date");
});

test("a week leaves out what was cancelled and what is outside it", () => {
  const raw = (id: string, d: number, status = "confirmed") => ({ id, status, startsAt: at(d, 9), endsAt: at(d, 10) });
  const w = weekOf({ events: [raw("in", 15), raw("gone", 15, "canceled"), raw("before", 13), raw("after", 21)], next: "more" }, { from: at(14), to: at(21) });
  assert.deepEqual(w.events.map((e) => e.id), ["in"]);
  assert.equal(w.more, true);
});

test("words of others are only text, and only a safe address is a call to join", () => {
  const bad = '"><img src=x onerror=alert(1)>';
  const e = eventOf({ id: bad, title: bad, location: bad, description: "&lt;script&gt;x&lt;/script&gt;", joinUrl: "javascript:alert(1)", startsAt: at(17, 9), endsAt: at(17, 10), attendees: [{ email: bad, name: bad, response: "accepted" }] });
  assert.equal(e.join, "");
  assert.equal(plainWords("<p>One</p><p>Two &amp; three</p>"), "One\nTwo & three");
  const cals = [{ id: "", title: bad, color: `red;background:url(x)${bad}` }];
  const html = gridHtml(weekDays(at(17)), [e], cals, at(17), "") + eventHtml({ event: e, mine: "" }, cals, at(17), { sure: false, busy: false, said: bad, all: true });
  assert.doesNotMatch(html, /<img|<script|url\(x\)/);
});

test("a change leaves the guests alone when they are the same, and keeps their answers when one is added", async () => {
  const guests = [{ email: "Ana@x.test", name: "Ana", response: "accepted" }];
  const w = { id: "e", version: 3, title: "T", startsAt: at(17, 9), endsAt: at(17, 10), allDay: false, where: "", guests };
  const same = await input("calendar.change", { ...w, emails: ["ana@x.test"] });
  assert.equal("attendees" in same, false);
  assert.deepEqual([same["scope"], same["expectedVersion"]], ["this", 3]);
  const more = await input("calendar.change", { ...w, emails: ["ana@x.test", "b@x.test"] });
  assert.deepEqual(more["attendees"], [{ email: "ana@x.test", name: "Ana", response: "accepted" }, { email: "b@x.test" }]);
});

test("the first event of a person without a calendar makes one, once for each try", async () => {
  const calls: unknown[] = [];
  const call = async (cap: string, i: unknown) => (calls.push([cap, i]), { calendar: { id: "cal_new" } });
  const w = { title: "T", startsAt: at(17), endsAt: addDays(at(17), 1), allDay: true, where: "", emails: [], calendarId: "", key: "k1" };
  const out = await input("calendar.add", w, call);
  assert.deepEqual(calls, [["calendar.create_calendar", { title: "Calendar", personal: true, idempotencyKey: "k1:calendar" }]]);
  assert.deepEqual([out["calendarId"], out["startsAt"], out["idempotencyKey"]], ["cal_new", Date.UTC(2026, 11, 17), "k1"]);
});
