// Screens of the app as it was that still do what a 2.0 screen does not yet. The host knows what this person may open: a line for a screen they may not open is left out.
export type OlderId =
  /* one thing, on the page of the app as it was that opens it */
  | `automation:${string}` | `file:${string}`
  /* a page of the app as it was, behind a window's "More" (more.ts) */
  | "dial" | "record-types"
  | "automations-all" | "forms" | "sites" | "templates"
  | "numbers";

/** The opener of a screen (`at`: the part of 2.0 to come back to); "computer" when it is this person's but does not open on a phone; "absent" when this kind of Space has no such thing; null when it is for somebody else. */
export type Older = (id: OlderId) => ((at?: string) => void) | "computer" | "absent" | null;

/** A Personal Space has no company pages at all, so a company page that answers "absent" tells which kind this is. */
export const personalSpace = (older: Older | undefined): boolean => older?.("numbers") === "absent";

/** One line that opens an old screen, the sentence that says where to do it instead, or nothing. The surface's click handler reads data-a="older". */
export const olderLine = (older: Older | undefined, id: OlderId, label: string, onPhone = "Change this on a computer."): string => {
  const open = older?.(id);
  if (open === "computer") return `<p class="vs-l">${onPhone}</p>`;
  return typeof open === "function" ? `<p class="vs-l"><button class="vs-w" data-a="older" data-id="${id}">${label}</button></p>` : "";
};

/** A press on such a line. True when the window changed since it was drawn, so the surface draws again and the line says what is true now. */
export const openOld = (older: Older | undefined, id: OlderId, at?: string): boolean => {
  const open = older?.(id);
  if (typeof open === "function") open(at);
  return open === "computer";
};
