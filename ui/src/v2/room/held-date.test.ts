// When a chat says the time in the middle, and which message a picked day goes to.
import test from "node:test";
import assert from "node:assert/strict";
import { dayOf, firstOn } from "./held-date.ts";
import { GAP_MS, dayLabel, layout, localizeView } from "./model.ts";
import type { Message, ThreadView } from "./queries.ts";

const NOW = Date.parse("2026-12-31T20:00:00Z");
const said = (id: string, when: string): Message => ({ k: "m", id, day: "", at: "", ts: Date.parse(when), by: "mira", text: id }) as Message;
const lines = (messages: Message[]): string[] =>
  layout(localizeView({ thread: { id: "t" }, messages } as unknown as ThreadView, NOW, "UTC")).flatMap((e) => (e.kind === "day" ? [`${e.label} ${e.at}`] : []));

test("the time is said when the day changes and after an hour of silence, not in between", () => {
  const all = [said("a", "2026-12-29T09:00:00Z"), said("b", "2026-12-29T09:59:59Z"), said("c", "2026-12-30T10:00:00Z"), said("d", "2026-12-31T08:00:00Z"), said("e", "2026-12-31T09:00:00Z")];
  assert.equal(GAP_MS, 3_600_000);
  assert.deepEqual(lines(all), ["Tue 29 Dec 9:00 AM", "Yesterday 10:00 AM", "Today 8:00 AM", "Today 9:00 AM"]);
});

test("a day is Today, Yesterday, else its date, counted in the reader's zone", () => {
  assert.equal(dayLabel(Date.parse("2026-12-30T18:00:00Z"), NOW, "UTC"), "Yesterday");
  assert.equal(dayLabel(Date.parse("2026-12-31T17:30:00Z"), NOW, "Asia/Bangkok"), "Today");
  assert.equal(dayLabel(Date.parse("2026-12-29T08:00:00Z"), NOW, "UTC"), "Tue 29 Dec");
});

test("a picked day goes to its first message, else the next one said, else the newest", () => {
  const all = [said("a", "2026-12-28T09:00:00Z"), said("b", "2026-12-30T09:00:00Z"), said("c", "2026-12-31T09:00:00Z")];
  const to = (day: string): string | undefined => firstOn(all, dayOf(day)!, "UTC")[0];
  assert.deepEqual(["2026-12-01", "2026-12-28", "2026-12-29", "2026-12-31", "2027-01-02"].map(to), ["a", "a", "b", "c", "c"]);
  assert.deepEqual(firstOn([], 1, "UTC"), []);
  assert.equal(dayOf(""), null);
  assert.equal(dayOf("2026-12"), null);
});
