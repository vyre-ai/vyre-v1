// The Space runs on its owner's clock, so setup keeps the time zone of the computer it is done on. Without it a check-in "at 09:00" and a goal's quiet hours are UTC.

import { offsetMinAt, validZone, zoneCity } from "../../../../lib/zones.ts";

type Call = (cap: string, input: Record<string, unknown>) => Promise<unknown>;

/** Sets the zone unless the person chose one. Throws when the server did not answer as it should. */
async function saveUnlessChosen(call: Call, zone: string): Promise<boolean> {
  const { row } = (await call("settings.get", { key: "profile.timezone" })) as { row: { source: string } };
  if (row.source === "person") return false;
  await call("settings.set", { key: "profile.timezone", value: zone });
  return true;
}

/** Keep this computer's time zone as the person's own, unless they have one. A refusal never undoes a finished setup: the zone can still be set in Settings. */
export async function keepOwnZone(call: Call, zone: string | undefined = Intl.DateTimeFormat().resolvedOptions().timeZone): Promise<boolean> {
  if (!zone) return false;
  try {
    return await saveUnlessChosen(call, zone);
  } catch {
    return false; // not saved: Settings shows the zone and asks for it there
  }
}

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void };

/** For somebody already in. This computer's zone becomes theirs the first time Vyre sees it here, and again when the computer's own zone changes (a trip, a move). A zone picked by hand after that
 * stays, because the computer has not changed. Says which zone they had when that changes what the clock reads, so the screen can offer Undo. A failure is not remembered and is tried again. */
export async function followComputerZone(call: Call, store: Store | undefined, who: string, zone: string, now: number): Promise<{ from: string } | null> {
  // a browser that hides where it is says UTC: that is not a place anybody moved to
  if (!validZone(zone) || zone === "UTC") return null;
  const key = `vyre.zone-seen:${who}`;
  try {
    // nowhere to remember what was seen: only fill in a zone that is missing, or every opening would undo a chosen one
    if (!store) {
      await saveUnlessChosen(call, zone);
      return null;
    }
    if (store.getItem(key) === zone) return null;
    const { row } = (await call("settings.get", { key: "profile.timezone" })) as { row: { value: unknown; source: string } };
    const had = row.source === "person" && validZone(row.value) ? row.value : undefined;
    if (had !== zone) await call("settings.set", { key: "profile.timezone", value: zone });
    store.setItem(key, zone);
    return had !== undefined && offsetMinAt(now, had) !== offsetMinAt(now, zone) ? { from: had } : null;
  } catch {
    return null; // not saved: the next opening tries again
  }
}

/** The line that says the zone moved, and Undo, which puts the old one back. The computer has not changed since, so it is not moved again. */
export function zoneLine(call: Call, from: string, to: string, told: (line: { words: string; undo(): void } | null) => void): void {
  const words = `Your time zone is now ${zoneCity(to)}, as on this computer.`;
  const undo = (): void => {
    void call("settings.set", { key: "profile.timezone", value: from }).then(
      () => told(null),
      () => told({ words: `That did not save. Your time zone is still ${zoneCity(to)}.`, undo }),
    );
  };
  told({ words, undo });
}
