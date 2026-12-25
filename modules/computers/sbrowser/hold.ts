// A person at the controls of an agent's Space browser (owner ruling 6 Nov: while a person has taken over, the agent's tools wait). The module keeps the hold in its own table, so every chrome_* tool of the
// agent is refused here, before the call reaches the browser service, and the hold outlives a restart of that service (browserd keeps its copy in memory only; a restarted one is told again).
// A hold nobody is using ends by itself: when the person who took over has not had their own live view open nor sent input for HOLD_IDLE_MS, the agent gets the controls back, so an abandoned takeover never
// blocks the agent for good. Only that person keeps it in use: never the agent's calls (it polls chrome_status while it waits) and never someone else watching. An open view counts only for
// OPEN_VIEW_MS after their last input (a page forgotten on a screen), and the half-minute pass judges every hold, so one ends although nobody calls on the browser.
// The table is the one truth: every call to the browser service carries the hold as it stands (BrowserToolCall.hold), and browserd's own copy follows it, so a give back it missed is repaired by the next call.
import { ensure, rowsOf } from "../projections.ts";
import type { CompCtx } from "../projections.ts";
import type { ProfileRow, SpaceBrowser } from "./port.ts";

/** How long a takeover lasts with nobody watching or acting before the agent gets its browser back. */
export const HOLD_IDLE_MS = 15 * 60_000;
/** How long after their last input the holder's open view still counts as use (so an untouched one is given back within HOLD_IDLE_MS more: an hour in all). */
export const OPEN_VIEW_MS = 45 * 60_000;
export const HELD_LINE =
  "A person has the controls. The tools wait until they give them back; if nobody uses them for 15 minutes, they come back to you by themselves.";

/** The tools that only look or stop: they run while a person has the controls (browserd's rule too). */
export const DURING_HOLD: ReadonlySet<string> = new Set(["chrome_status", "chrome_stop"]);

export interface Hold {
  profileId: string;
  personId: string;
  since: number;
  seen: number;
}

const holdRow = (ctx: Pick<CompCtx, "db">, profileId: string): Hold | null => {
  ensure(ctx.db);
  const r = rowsOf(
    ctx.db,
    "SELECT profile_id, person_id, since, seen FROM computers_browser_hold WHERE profile_id = ?",
    profileId,
  )[0];
  return r
    ? {
        profileId: String(r["profile_id"]),
        personId: String(r["person_id"]),
        since: Number(r["since"]),
        seen: Number(r["seen"]),
      }
    : null;
};

export function setHold(ctx: Pick<CompCtx, "db" | "now">, profileId: string, personId: string): void {
  ensure(ctx.db);
  const now = ctx.now();
  ctx.db.run("DELETE FROM computers_browser_hold WHERE profile_id = ?", profileId);
  ctx.db.run(
    "INSERT INTO computers_browser_hold (profile_id, person_id, since, seen) VALUES (?, ?, ?, ?)",
    profileId,
    personId,
    now,
    now,
  );
}

export function dropHold(ctx: Pick<CompCtx, "db">, profileId: string): void {
  ctx.db.run("DELETE FROM computers_browser_hold WHERE profile_id = ?", profileId);
}

/** The person was there (opened the live view, sent input): the hold is in use. */
export function touchHold(ctx: Pick<CompCtx, "db" | "now">, profileId: string, personId: string): void {
  ctx.db.run(
    "UPDATE computers_browser_hold SET seen = ? WHERE profile_id = ? AND person_id = ?",
    ctx.now(),
    profileId,
    personId,
  );
}

/** The service lets go of whoever has the controls now. The time goes with it, so a take-over that begins later stays. */
const letGo = (ctx: CompCtx, sb: SpaceBrowser, profileId: string): Promise<void> =>
  sb.giveBack(profileId, { before: ctx.now() });

/**
 * The hold on a profile as it stands now, or null. Asks the browser service once: someone watching, or input since `seen`, keeps it in use; a service that lost its copy (it restarted) is told again; a
 * hold unused for HOLD_IDLE_MS ends here (the agent gets the controls back and the service is told).
 */
export async function currentHold(ctx: CompCtx, sb: SpaceBrowser, profileId: string): Promise<Hold | null> {
  if (!holdRow(ctx, profileId)) return null;
  let row: ProfileRow | undefined;
  let answered = false;
  try {
    row = (await sb.profiles()).profiles.find((p) => p.profileId === profileId);
    answered = true;
  } catch {
    /* the service does not answer: the hold stands as it is */
  }
  // read after the wait: the controls may have been given back or taken again meanwhile, and only the hold as it stands now is judged
  const h = holdRow(ctx, profileId);
  if (!h) return null;
  const now = ctx.now();
  if (row && row.takeoverBy === h.personId) {
    const input = row.personActiveAt ?? 0;
    const viewed = (row.holderViews ?? 0) > 0 && now - Math.max(h.since, input) < OPEN_VIEW_MS ? now : 0;
    const last = Math.max(h.seen, viewed, input > h.since ? input : 0);
    if (last > h.seen) {
      ctx.db.run("UPDATE computers_browser_hold SET seen = ? WHERE profile_id = ?", last, profileId);
      h.seen = last;
    }
  }
  if (now - h.seen >= HOLD_IDLE_MS) {
    dropHold(ctx, profileId);
    try {
      await letGo(ctx, sb, profileId);
    } catch {
      /* the periodic pass */
    }
    ctx.log.info("sbrowser: a takeover nobody used ended; the agent has its browser back", {
      profileId,
      personId: h.personId,
    });
    return holdRow(ctx, profileId);
  }
  // a service that restarted holds nothing: it is told again, so the person's input keeps reaching the page and the agent's own path through the service waits too
  if (answered && row?.takeoverBy === undefined) {
    try {
      await sb.takeover({ profileId, personId: h.personId, space: ctx.space });
      // given back, or taken by somebody else, while the service was told: it hears how it stands now
      const now = holdRow(ctx, profileId);
      if (!now) await letGo(ctx, sb, profileId);
      else if (now.personId !== h.personId)
        await sb.takeover({ profileId, personId: now.personId, space: ctx.space });
    } catch {
      /* the module's hold still refuses the agent */
    }
  }
  return holdRow(ctx, profileId);
}

/** Does this person hold this profile now (the module's word, not only the service's)? */
export const heldBy = (ctx: Pick<CompCtx, "db">, profileId: string): string | null =>
  holdRow(ctx, profileId)?.personId ?? null;

/** The periodic pass: browserd's copy follows the table both ways (a takeover it kept after a give back or an expiry it missed is cleared; one it lost on a restart is told again). */
// `readAt`: when browserd's rows were read (the table is read after them, and a take over writes the table before it tells browserd, so a takeover browserd reports is already in the table);
// the release carries it, so browserd never lets go of a takeover that began after the reading.
export async function syncHolds(
  ctx: CompCtx,
  sb: SpaceBrowser,
  rows: readonly ProfileRow[],
  readAt: number,
): Promise<void> {
  // every hold is judged here, not only when somebody calls on the browser: one whose page was closed ends by itself
  ensure(ctx.db);
  for (const r of rowsOf(ctx.db, "SELECT profile_id FROM computers_browser_hold"))
    await currentHold(ctx, sb, String(r["profile_id"]));
  for (const r of rows) {
    // another Space's profile on a shared container is never released: its takeovers are in that Space's table, not this one (a profile is this Space's when its calls said so)
    const h = holdRow(ctx, r.profileId);
    if (r.takeoverBy !== undefined && h === null && r.spaceId === ctx.space) {
      try {
        await sb.giveBack(r.profileId, { before: readAt });
      } catch {
        /* the next pass */
      }
    } else if (h !== null && r.takeoverBy !== undefined && r.takeoverBy !== h.personId) {
      // one the service lost altogether was told again above
      try {
        await sb.takeover({ profileId: r.profileId, personId: h.personId, space: ctx.space });
      } catch {
        /* the module refuses the agent anyway */
      }
    }
  }
}
