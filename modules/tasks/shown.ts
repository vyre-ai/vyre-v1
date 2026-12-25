// Which card of a held message a person read, as one short value: the hash the approval is bound to, and how often the Gate has redrawn the card. tasks.get hands it out and an Allow hands it back, so words that changed while a page was open are never sent unread.
import type { Task } from "./projections.ts";

type Shown = { input?: { draftId?: unknown }; noteBase?: unknown; outward?: { edited?: unknown } };

export const REDRAWN = "gate.redrawn";

/** Only a held act that can differ from an older card has one: anything the Gate has redrawn, and a message that comes from a saved draft or was edited. */
export function shownDigest(t: Task): string | undefined {
  if (t.source?.kind !== "gate" || t.payloadHash === undefined || t.state === "done" || t.state === "canceled")
    return undefined;
  const redrawn = t.workingNotes[REDRAWN];
  const d = (t.blocks[0]?.data ?? {}) as Shown;
  if (
    redrawn === undefined &&
    (!d.outward || (typeof d.input?.draftId !== "string" && d.noteBase === undefined && !d.outward.edited))
  )
    return undefined;
  return `${redrawn ?? "0"}.${t.payloadHash}`;
}
