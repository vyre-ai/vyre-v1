// A server claimed without a name is left with its own id for a name, and screens then say "your Space". At start it is named after its owner instead; an admin renames it like any Space.

/** What an unnamed Space is called once its owner has a name. Null when it already has one, or the owner has none yet. */
export function nameForUnnamed(current: string, space: string, ownerName: string | undefined): string | null {
  const now = current.trim();
  if (now !== "" && now !== space && !/^spc_/i.test(now)) return null;
  const first = (ownerName ?? "").trim().split(/\s+/)[0];
  return first ? `${first}'s Space` : null;
}
