// Which card of a held message a person read, as one short value: the hash the approval is bound to, and how often the Gate has redrawn the card. tasks.get hands it out and an Allow hands it back, so words that changed while a page was open are never sent unread.
import type { Task } from "./projections.ts";

type Shown = { input?: { draftId?: unknown }; noteBase?: unknown; outward?: { edited?: unknown } };

export const REDRAWN = "gate.redrawn";

/** Only a held message whose words can differ from an older card has one: it comes from a saved draft, was redrawn, or was edited. */
export function shownDigest(t: Task): string | undefined {
  if (t.source?.kind !== "gate" || t.payloadHash === undefined || t.state === "done" || t.state === "canceled") return undefined;
  const d = (t.blocks[0]?.data ?? {}) as Shown;
  if (!d.outward || (typeof d.input?.draftId !== "string" && d.noteBase === undefined && !d.outward.edited)) return undefined;
  return `${t.workingNotes[REDRAWN] ?? "0"}.${t.payloadHash}`;
}
