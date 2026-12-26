// The Space runs on its owner's clock, so setup keeps the time zone of the computer it is done on. Without it a check-in "at 09:00" and a goal's quiet hours are UTC.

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

/** The same for somebody who is already in: asked once on this device for this person, so opening Vyre costs no request after that. A failure is not remembered and is tried again next time. */
export async function keepOwnZoneOnce(
  call: Call,
  store: { getItem(k: string): string | null; setItem(k: string, v: string): void } | undefined,
  who: string,
  zone: string | undefined = Intl.DateTimeFormat().resolvedOptions().timeZone,
): Promise<void> {
  const key = `vyre.zone-kept:${who}`;
  try {
    if (!zone || store?.getItem(key)) return;
    await saveUnlessChosen(call, zone);
    store?.setItem(key, "1");
  } catch {
    return; // not saved: the next opening tries again
  }
}
