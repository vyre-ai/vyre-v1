// A meeting an agent asks to plan is checked before it is parked: the calendar it would go in is chosen now, and an agent that may not write there is told at once. Otherwise a person was asked, pressed
// Allow and read "You do not have access to that" about their own calendar, and a Zoom meeting had already been made. The chosen calendar is written into the parked call, so the yes covers that one.
import { fail } from "../routes/errors.ts";
import { meetingCalendar, type PickableCalendar } from "../../../lib/meeting-calendar.ts";
import type { CtxSeed } from "../invoke.ts";
import type { GateHookDeps } from "./gate-hook.ts";

export function pinnedMeeting(
  callAs: () => ((cap: string, input: unknown, person: string) => Promise<unknown>) | null,
  mayWrite: (seed: CtxSeed, calendarId: string) => boolean,
  next: NonNullable<GateHookDeps["pin"]>,
): NonNullable<GateHookDeps["pin"]> {
  return async (cap, input, seed, runsAs) => {
    // a call that runs as the person on their yes is theirs: the agent needs no calendar for it
    if (cap !== "meetings.schedule" || runsAs !== "agent") return next(cap, input, seed, runsAs);
    const i = (input ?? {}) as { calendarId?: unknown; provider?: unknown };
    const traceId = seed.trace?.traceId ?? "0".repeat(32);
    let calendarId = typeof i.calendarId === "string" ? i.calendarId : undefined;
    if (!calendarId) {
      const read = callAs();
      const person = seed.actingFor?.startsWith("usr_") ? seed.actingFor : undefined;
      if (!read || !person) return input;
      const got = (await read("calendar.list_calendars", { scope: "mine" }, person)) as { calendars?: PickableCalendar[] };
      const pick = meetingCalendar(got.calendars ?? [], typeof i.provider === "string" ? i.provider : "none");
      if ("why" in pick) throw fail("validation.precondition_failed", traceId, { message: pick.why });
      calendarId = pick.id;
    }
    if (!mayWrite(seed, calendarId))
      throw fail("permission.no_grant", traceId, {
        message: "You have not been given this calendar, so nothing was planned and nobody was asked. Ask the person to share it with you, then plan the meeting again.",
        details: { cap, calendarId },
      });
    return { ...(input as object), calendarId };
  };
}
