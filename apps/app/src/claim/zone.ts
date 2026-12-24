// The Space runs on its owner's clock, so setup keeps the time zone of the computer it is done on. Without it a check-in "at 09:00" and a goal's quiet hours are UTC.

/** Keep this computer's time zone as the person's own, unless they have one. A refusal never undoes a finished setup: the zone can still be set in Settings. */
export async function keepOwnZone(
  call: (cap: string, input: Record<string, unknown>) => Promise<unknown>,
  zone: string | undefined = Intl.DateTimeFormat().resolvedOptions().timeZone,
): Promise<boolean> {
  if (!zone) return false;
  try {
    const { row } = (await call("settings.get", { key: "profile.timezone" })) as { row: { source: string } };
    if (row.source === "person") return false;
    await call("settings.set", { key: "profile.timezone", value: zone });
    return true;
  } catch {
    return false; // not saved: Settings shows the zone and asks for it there
  }
}
