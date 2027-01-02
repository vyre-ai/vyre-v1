// A meeting is said to start soon, once for each lead and start time, with whose calendar it is in.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, seedCalendar, seedEvent, MIN, NOW } from "../fixtures/harness.ts";
import { announceSoon } from "../handlers/soon.ts";

test("each lead is said once, a moved meeting again, and an all day or far off one not at all", async () => {
  const h = harness({ principal: { kind: "service", id: "svc_host" } });
  seedCalendar(h, "cld_work01", { title: "Work" });
  const in40 = seedEvent(h, "cev_in40", "cld_work01", NOW + 40 * MIN, NOW + 70 * MIN);
  seedEvent(h, "cev_day", "cld_work01", NOW + 30 * MIN, NOW + 60 * MIN, { allDay: true });
  seedEvent(h, "cev_far", "cld_work01", NOW + 90 * MIN, NOW + 100 * MIN);
  const soon = () => h.named("calendar_event.starting_soon").map((e) => [e.payload["eventId"], e.payload["minutes"]]);
  await announceSoon(h.ctx);
  await announceSoon(h.ctx);
  assert.deepEqual(soon(), [[in40, 60]]);
  assert.deepEqual(h.named("calendar_event.starting_soon")[0]!.payload, { eventId: in40, calendarId: "cld_work01", startsAt: NOW + 40 * MIN, minutes: 60, attendeeCount: 0, private: false, ownerId: "usr_maya01" });
  h.advance(26 * MIN);
  await announceSoon(h.ctx);
  assert.deepEqual(soon().filter(([id]) => id === in40), [[in40, 60], [in40, 15]]);
  h.ctx.db.run(`UPDATE calendar_event SET "startsAt" = ? WHERE id = ?`, NOW + 36 * MIN, in40);
  await announceSoon(h.ctx);
  assert.deepEqual(soon().filter(([id]) => id === in40).slice(2), [[in40, 60], [in40, 15]], "moved, so it is said again");
});
