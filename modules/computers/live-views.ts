// Open live views and a take-over. Whoever takes the controls may type a password a second later, so the views other people already have open end BEFORE the controls are given out, not at the next time a view is
// asked about its person. The host serves the views (host/src/routes/browser-stream.ts and compute-stream.ts) and says here how to end them; the take-over calls it in the same step in which it writes who holds the controls.
type EndOthers = (id: string, holder: string) => unknown;
const enders = new Set<EndOthers>();
/** How many take-overs each browser profile or computer has had since the server started. */
const takeovers = new Map<string, number>();

/** The host says how it ends every view of a browser profile or computer that is not the holder's. Returns how to take that back. */
export function onTakeOver(end: EndOthers): () => void {
  enders.add(end);
  return () => void enders.delete(end);
}

/** Call it after the holder is written down and before the controls are given out: an opening view that asked earlier is ended here, and one that asks later is told no. */
export function endOtherViews(id: string, holder: string): void {
  takeovers.set(id, takeOverCount(id) + 1);
  for (const end of enders) end(id, holder);
}

/**
 * Note this right before asking for a picture or sending a step. A higher count when the answer comes means somebody took the controls meanwhile (they may have given them back since): the answer may show what
 * they did, so it is given to nobody.
 */
export const takeOverCount = (id: string): number => takeovers.get(id) ?? 0;
