// The patches Vyre makes for a model that slips (ticket 746): each is here with what it does, and counts when it fires. A patch that stops firing as models get better is taken out.
// The engine writes the counts to the server log about once an hour; scripts/crutches.mjs adds them up from logs.db.

export const CRUTCHES = {
  "args-as-text": "a list or an object sent as its JSON text is read back (agent/src/tools/call.ts)",
  "due-as-words": "a to-do date written in the wrong shape is read as the day meant (agent/src/tools/fill.ts)",
  "read-again": "the same long read asked twice is answered with a short \"unchanged\" (agent/src/tools/repeat-read.ts)",
  "same-no-again": "a call refused twice for the same reason is told that another try will not help (agent/src/mcp/server.ts)",
  "step-left-open": "an agent that stopped with a step still open is started again (modules/engine/keep-on.ts)",
  "job-not-moved": "an agent that ended its turn without moving its job is told once (modules/engine/handlers/task-baton.ts)",
} as const;
export type Crutch = keyof typeof CRUTCHES;

const counts = new Map<Crutch, number>();

export function crutchFired(id: Crutch): void {
  counts.set(id, (counts.get(id) ?? 0) + 1);
}

/** What fired since the last call, then starts again from none. Null when nothing did. */
export function takeCrutchCounts(): Partial<Record<Crutch, number>> | null {
  if (counts.size === 0) return null;
  const out = Object.fromEntries(counts) as Partial<Record<Crutch, number>>;
  counts.clear();
  return out;
}
