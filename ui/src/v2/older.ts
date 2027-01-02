// What only the host knows about a person: may they call a number, and may they keep the company phone numbers (a Personal Space has none).
export type OlderId = "dial" | "numbers";

/** The opener of a screen (`at`: the part of 2.0 to come back to); "computer" when it is this person's but does not open on a phone; "absent" when this kind of Space has no such thing; null when it is for somebody else. */
export type Older = (id: OlderId) => ((at?: string) => void) | "computer" | "absent" | null;

/** A Personal Space has no company pages at all, so a company page that answers "absent" tells which kind this is. */
export const personalSpace = (older: Older | undefined): boolean => older?.("numbers") === "absent";

/** A press on a line that is done right there (a call). True when the window changed since it was drawn, so the surface draws again and the line says what is true now. */
export const openOld = (older: Older | undefined, id: OlderId, at?: string): boolean => {
  const open = older?.(id);
  if (typeof open === "function") open(at);
  return open === "computer";
};
