// Says that a meeting starts soon, once for each lead (lib/happenings.ts SOON_MINUTES): what a routine or an agent's watcher waits for to get ready for it. Ids and times only.
import { SOON_MINUTES } from "../../../lib/happenings.ts";
import { isTrustedService } from "../../../lib/trust.ts";
import { ensure } from "../projections.ts";
import type { CalCtx, Row } from "../projections.ts";
import { ownerOf } from "./events.ts";

const MIN = 60_000;
const KEPT_MS = 24 * 60 * MIN;

export async function announceSoon(ctx: CalCtx): Promise<{ said: number }> {
  ensure(ctx);
  if (!isTrustedService(ctx.principal)) return { said: 0 };
  const now = ctx.now();
  ctx.db.run(`DELETE FROM calendar_soon WHERE "startsAt" < ?`, now - KEPT_MS);
  const near = ctx.db.all(
    `SELECT id, "calendarId", "startsAt", "allDay", status, attendees, "bookedByAgentId" FROM calendar_event WHERE "startsAt" > ? AND "startsAt" <= ? AND deleted_at IS NULL`,
    now,
    now + Math.max(...SOON_MINUTES) * MIN,
  ) as Row[];
  let said = 0;
  for (const e of near) {
    if (Number(e["allDay"]) === 1 || e["status"] === "canceled") continue;
    const id = String(e["id"]);
    const startsAt = Number(e["startsAt"]);
    const calendarId = String(e["calendarId"]);
    for (const minutes of SOON_MINUTES) {
      if (startsAt - now > minutes * MIN) continue;
      if (ctx.db.all(`SELECT minutes FROM calendar_soon WHERE "eventId" = ? AND "startsAt" = ? AND minutes = ?`, id, startsAt, minutes).length > 0) continue;
      ctx.db.run(`INSERT INTO calendar_soon ("eventId", "startsAt", minutes) VALUES (?, ?, ?)`, id, startsAt, minutes);
      ctx.emit("calendar_event.starting_soon", `entity/${id}`, {
        eventId: id,
        calendarId,
        startsAt,
        minutes,
        attendeeCount: (JSON.parse(String(e["attendees"] ?? "[]")) as unknown[]).length,
        ...ownerOf(ctx, calendarId),
        ...(e["bookedByAgentId"] ? { bookedByAgentId: String(e["bookedByAgentId"]) } : {}),
      });
      said++;
    }
  }
  return { said };
}
